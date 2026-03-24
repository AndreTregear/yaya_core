/**
 * Rollout Collector — captures conversation trajectories for RL training.
 *
 * Generic version: works with any event bus and PII scrubber.
 * Collects user/assistant turn pairs with reward signals derived from
 * next-state analysis (positive feedback, corrections, re-queries, silence).
 *
 * Writes PII-scrubbed trajectories to JSONL files.
 */

import fs from 'node:fs';
import path from 'node:path';

// ── Types ──

export interface TrajectoryTurn {
  role: 'user' | 'assistant';
  content: string; // PII-scrubbed
  reward?: number; // -1, 0, +1
  rewardSource?: 'explicit' | 'requery' | 'correction' | 'silence';
  timestamp: number;
}

export interface Trajectory {
  sessionId: string;
  tenantId: string;
  turns: TrajectoryTurn[];
  completedAt?: number;
}

export interface IncomingMessage {
  tenantId: string;
  conversationId: string;
  direction: 'incoming' | 'outgoing';
  body: string;
}

export interface RolloutCollectorConfig {
  /** Directory for JSONL rollout files. Default: /tmp/rl-rollouts */
  rolloutDir?: string;
  /** PII scrubbing function. Default: identity (no scrubbing) */
  scrubFn?: (text: string) => string;
  /** Session timeout in ms. Default: 30 minutes */
  sessionTimeoutMs?: number;
  /** Silence timeout in ms. Default: 5 minutes */
  silenceTimeoutMs?: number;
  /** Patterns that indicate positive feedback */
  positivePatterns?: RegExp[];
  /** Patterns that indicate corrections */
  correctionPatterns?: RegExp[];
  /** Minimum text similarity for re-query detection. Default: 0.6 */
  requerySimilarity?: number;
}

// ── Default reward signal patterns ──

const DEFAULT_POSITIVE_PATTERNS = [
  /\b(?:thanks|thank\s*you|perfect|great|excellent|ok(?:ay)?|good|correct|exactly|awesome|nice)\b/i,
  /👍|✅|🙏|💯|🎉/,
];

const DEFAULT_CORRECTION_PATTERNS = [
  /\b(?:no[,.]?\s+(?:that's|it's|is)|wrong|incorrect|error|mistake|not\s+right)\b/i,
  /\b(?:correct\s+that|fix\s+that|try\s+again|not\s+what)\b/i,
];

// ── Utilities ──

function sessionKey(tenantId: string, conversationId: string): string {
  return `${tenantId}:${conversationId}`;
}

/** Simple Jaccard similarity on word sets for re-query detection. */
function textSimilarity(a: string, b: string): number {
  const wordsA = new Set(a.toLowerCase().split(/\s+/).filter(Boolean));
  const wordsB = new Set(b.toLowerCase().split(/\s+/).filter(Boolean));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }
  return intersection / (wordsA.size + wordsB.size - intersection);
}

function todayFileName(): string {
  const d = new Date();
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `rollouts-${yyyy}-${mm}-${dd}.jsonl`;
}

// ── Collector ──

export class RolloutCollector {
  /** Active sessions: key → trajectory */
  private sessions = new Map<string, Trajectory>();
  /** Timer refs for silence detection */
  private silenceTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private running = false;

  private readonly rolloutDir: string;
  private readonly scrubFn: (text: string) => string;
  private readonly sessionTimeoutMs: number;
  private readonly silenceTimeoutMs: number;
  private readonly positivePatterns: RegExp[];
  private readonly correctionPatterns: RegExp[];
  private readonly requerySimilarity: number;

  constructor(config: RolloutCollectorConfig = {}) {
    this.rolloutDir = config.rolloutDir || process.env.RL_ROLLOUT_DIR || '/tmp/rl-rollouts';
    this.scrubFn = config.scrubFn || ((text: string) => text);
    this.sessionTimeoutMs = config.sessionTimeoutMs || 30 * 60 * 1000;
    this.silenceTimeoutMs = config.silenceTimeoutMs || 5 * 60 * 1000;
    this.positivePatterns = config.positivePatterns || DEFAULT_POSITIVE_PATTERNS;
    this.correctionPatterns = config.correctionPatterns || DEFAULT_CORRECTION_PATTERNS;
    this.requerySimilarity = config.requerySimilarity || 0.6;
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    fs.mkdirSync(this.rolloutDir, { recursive: true });
  }

  stop(): void {
    this.running = false;
    // Flush all open sessions
    for (const [key, trajectory] of this.sessions) {
      this.flushTrajectory(trajectory);
      this.sessions.delete(key);
    }
    for (const timer of this.silenceTimers.values()) {
      clearTimeout(timer);
    }
    this.silenceTimers.clear();
  }

  /**
   * Record a message (incoming or outgoing).
   * Call this from your event bus / message pipeline.
   */
  recordMessage(msg: IncomingMessage): void {
    if (!this.running || !msg.tenantId) return;

    const key = sessionKey(msg.tenantId, msg.conversationId);
    const session = this.getOrCreateSession(msg.tenantId, msg.conversationId);

    if (msg.direction === 'incoming') {
      // Check for next-state signals on the previous assistant turn
      this.scoreLastAssistantTurn(session, msg.body);

      session.turns.push({
        role: 'user',
        content: this.scrubFn(msg.body),
        timestamp: Date.now(),
      });
    } else if (msg.direction === 'outgoing') {
      session.turns.push({
        role: 'assistant',
        content: this.scrubFn(msg.body),
        timestamp: Date.now(),
      });

      // Start silence timer — if user doesn't respond, mark neutral
      this.resetSilenceTimer(key, session);
    }
  }

  /**
   * Record a failed assistant response (e.g., AI error).
   */
  recordFailure(tenantId: string, conversationId: string): void {
    const session = this.getOrCreateSession(tenantId, conversationId);
    const lastTurn = session.turns[session.turns.length - 1];
    if (lastTurn?.role === 'user') {
      session.turns.push({
        role: 'assistant',
        content: '[AGENT_ERROR]',
        reward: -1,
        rewardSource: 'correction',
        timestamp: Date.now(),
      });
    }
  }

  /** Get or create a session for a tenant+conversation pair. */
  private getOrCreateSession(tenantId: string, conversationId: string): Trajectory {
    const key = sessionKey(tenantId, conversationId);
    const existing = this.sessions.get(key);

    if (existing) {
      const lastTurn = existing.turns[existing.turns.length - 1];
      const elapsed = lastTurn ? Date.now() - lastTurn.timestamp : Infinity;
      if (elapsed < this.sessionTimeoutMs) {
        return existing;
      }
      // Session expired — flush and create new
      this.flushTrajectory(existing);
    }

    const session: Trajectory = {
      sessionId: `${tenantId}_${conversationId}_${Date.now()}`,
      tenantId,
      turns: [],
    };
    this.sessions.set(key, session);
    return session;
  }

  /**
   * Score the previous assistant turn based on the user's next message.
   * This is the "next-state signal" for reward modeling.
   */
  private scoreLastAssistantTurn(session: Trajectory, userMessage: string): void {
    const lastAssistant = this.findLastUnscored(session, 'assistant');
    if (!lastAssistant) return;

    // Positive feedback?
    if (this.positivePatterns.some((p) => p.test(userMessage))) {
      lastAssistant.reward = 1;
      lastAssistant.rewardSource = 'explicit';
      return;
    }

    // Correction?
    if (this.correctionPatterns.some((p) => p.test(userMessage))) {
      lastAssistant.reward = -1;
      lastAssistant.rewardSource = 'correction';
      return;
    }

    // Re-query? Compare with the previous user message
    const lastUser = this.findLastTurn(session, 'user');
    if (lastUser && textSimilarity(lastUser.content, userMessage) >= this.requerySimilarity) {
      lastAssistant.reward = -1;
      lastAssistant.rewardSource = 'requery';
      return;
    }

    // Default: neutral (user continued conversation normally)
    lastAssistant.reward = 0;
    lastAssistant.rewardSource = 'silence';
  }

  private findLastUnscored(session: Trajectory, role: string): TrajectoryTurn | undefined {
    for (let i = session.turns.length - 1; i >= 0; i--) {
      const turn = session.turns[i];
      if (turn.role === role && turn.reward === undefined) return turn;
    }
    return undefined;
  }

  private findLastTurn(session: Trajectory, role: string): TrajectoryTurn | undefined {
    for (let i = session.turns.length - 1; i >= 0; i--) {
      if (session.turns[i].role === role) return session.turns[i];
    }
    return undefined;
  }

  /** Start/reset a timer that marks the last assistant turn as neutral on silence. */
  private resetSilenceTimer(key: string, session: Trajectory): void {
    const existing = this.silenceTimers.get(key);
    if (existing) clearTimeout(existing);

    const timer = setTimeout(() => {
      const lastAssistant = this.findLastUnscored(session, 'assistant');
      if (lastAssistant) {
        lastAssistant.reward = 0;
        lastAssistant.rewardSource = 'silence';
      }
      this.silenceTimers.delete(key);
    }, this.silenceTimeoutMs);

    timer.unref();
    this.silenceTimers.set(key, timer);
  }

  /** Write a completed trajectory to the daily JSONL file. */
  private flushTrajectory(trajectory: Trajectory): void {
    const scoredTurns = trajectory.turns.filter((t) => t.role === 'assistant' && t.reward !== undefined);
    if (scoredTurns.length === 0) return;

    trajectory.completedAt = Date.now();

    // Strip tenantId from the output (kept only for session grouping)
    const output = {
      sessionId: trajectory.sessionId,
      turns: trajectory.turns.map(({ role, content, reward, rewardSource }) => ({
        role,
        content,
        ...(reward !== undefined ? { reward, rewardSource } : {}),
      })),
      completedAt: trajectory.completedAt,
    };

    const filePath = path.join(this.rolloutDir, todayFileName());

    try {
      fs.appendFileSync(filePath, JSON.stringify(output) + '\n');
    } catch {
      // Silently fail — caller can check countScoredTurnsToday()
    }
  }

  /** Expose session count for monitoring. */
  getActiveSessionCount(): number {
    return this.sessions.size;
  }

  /** Count scored turns across all today's rollouts (for training threshold). */
  countScoredTurnsToday(): number {
    const filePath = path.join(this.rolloutDir, todayFileName());
    try {
      const data = fs.readFileSync(filePath, 'utf-8');
      let count = 0;
      for (const line of data.split('\n')) {
        if (!line.trim()) continue;
        try {
          const traj = JSON.parse(line) as { turns: Array<{ reward?: number }> };
          count += traj.turns.filter((t) => t.reward !== undefined).length;
        } catch {
          // skip malformed lines
        }
      }
      return count;
    } catch {
      return 0;
    }
  }
}
