/**
 * A/B Test Manager — evaluates new LoRA adapters before promotion.
 *
 * Generic version: uses injected DB adapter for persistence.
 * When a new adapter is trained:
 * 1. Create a test routing X% of traffic to the candidate
 * 2. Compare metrics: re-query rate, explicit feedback, response quality
 * 3. After threshold or duration: promote or rollback
 */

// ── Types ──

export interface ABTestMetrics {
  interactions: number;
  reQueryRate: number;
  positiveFeedback: number;
}

export interface ABTest {
  id: number;
  baseAdapter: string;
  candidateAdapter: string;
  trafficSplit: number;
  startedAt: string;
  endedAt: string | null;
  status: 'running' | 'promoted' | 'rolled-back';
  baseMetrics: ABTestMetrics;
  candidateMetrics: ABTestMetrics;
  result: string | null;
}

export interface ABTestDB {
  /** Get the active running test, if any. */
  getActiveTest(): Promise<ABTest | null>;
  /** Create a new A/B test. Returns the test ID. */
  createTest(baseAdapter: string, candidateAdapter: string, trafficSplit: number): Promise<number>;
  /** Update metrics for a test variant. */
  updateMetrics(testId: number, variant: 'base' | 'candidate', metrics: ABTestMetrics): Promise<void>;
  /** Conclude a test with a status and result message. */
  concludeTest(testId: number, status: 'promoted' | 'rolled-back', result: string): Promise<void>;
  /** Get recent test history. */
  getRecentTests?(limit: number): Promise<ABTest[]>;
}

export interface ABTestConfig {
  /** Database adapter for test persistence. */
  db: ABTestDB;
  /** Default traffic split for candidates. Default: 0.10 (10%) */
  defaultTrafficSplit?: number;
  /** Minimum total interactions before evaluation. Default: 100 */
  minInteractions?: number;
  /** Maximum test duration in ms. Default: 48 hours */
  maxDurationMs?: number;
  /** Required improvement threshold to promote. Default: 0.05 (5%) */
  improvementThreshold?: number;
  /** Evaluation check interval in ms. Default: 15 minutes */
  checkIntervalMs?: number;
}

function defaultMetrics(): ABTestMetrics {
  return { interactions: 0, reQueryRate: 0, positiveFeedback: 0 };
}

// ── Manager ──

export class ABTestManager {
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private running = false;

  private readonly db: ABTestDB;
  private readonly defaultTrafficSplit: number;
  private readonly minInteractions: number;
  private readonly maxDurationMs: number;
  private readonly improvementThreshold: number;
  private readonly checkIntervalMs: number;

  constructor(config: ABTestConfig) {
    this.db = config.db;
    this.defaultTrafficSplit = config.defaultTrafficSplit || 0.10;
    this.minInteractions = config.minInteractions || 100;
    this.maxDurationMs = config.maxDurationMs || 48 * 60 * 60 * 1000;
    this.improvementThreshold = config.improvementThreshold || 0.05;
    this.checkIntervalMs = config.checkIntervalMs || 15 * 60 * 1000;
  }

  start(): void {
    if (this.running) return;
    this.running = true;

    this.checkTimer = setInterval(() => this.evaluateActiveTests(), this.checkIntervalMs);
    this.checkTimer.unref();
  }

  stop(): void {
    this.running = false;
    if (this.checkTimer) {
      clearInterval(this.checkTimer);
      this.checkTimer = null;
    }
  }

  /**
   * Create a new A/B test for a candidate adapter.
   * Returns the test ID.
   */
  async createTest(
    baseAdapter: string,
    candidateAdapter: string,
    trafficSplit?: number,
  ): Promise<number> {
    const active = await this.db.getActiveTest();
    if (active) {
      throw new Error(`A/B test ${active.id} is already running. Finish it before starting a new one.`);
    }

    return this.db.createTest(baseAdapter, candidateAdapter, trafficSplit ?? this.defaultTrafficSplit);
  }

  /**
   * Route a request: returns which adapter to use.
   * If no test is active, returns null (use default).
   */
  async routeRequest(): Promise<{ adapter: string; variant: 'base' | 'candidate' } | null> {
    const test = await this.db.getActiveTest();
    if (!test) return null;

    const useCandidate = Math.random() < test.trafficSplit;
    return {
      adapter: useCandidate ? test.candidateAdapter : test.baseAdapter,
      variant: useCandidate ? 'candidate' : 'base',
    };
  }

  /**
   * Record an interaction result for the active test.
   */
  async recordInteraction(
    variant: 'base' | 'candidate',
    wasReQuery: boolean,
    wasPositive: boolean,
  ): Promise<void> {
    const test = await this.db.getActiveTest();
    if (!test) return;

    const current = variant === 'base' ? test.baseMetrics : test.candidateMetrics;

    const newInteractions = current.interactions + 1;
    const newReQueryCount = (current.reQueryRate * current.interactions) + (wasReQuery ? 1 : 0);
    const newPositiveCount = (current.positiveFeedback * current.interactions) + (wasPositive ? 1 : 0);

    const updatedMetrics: ABTestMetrics = {
      interactions: newInteractions,
      reQueryRate: newReQueryCount / newInteractions,
      positiveFeedback: newPositiveCount / newInteractions,
    };

    await this.db.updateMetrics(test.id, variant, updatedMetrics);
  }

  /** Evaluate active tests and promote/rollback if thresholds are met. */
  private async evaluateActiveTests(): Promise<void> {
    const test = await this.db.getActiveTest();
    if (!test) return;

    const elapsed = Date.now() - new Date(test.startedAt).getTime();
    const totalInteractions = test.baseMetrics.interactions + test.candidateMetrics.interactions;

    // Not enough data yet?
    if (totalInteractions < this.minInteractions && elapsed < this.maxDurationMs) {
      return;
    }

    const decision = this.evaluateMetrics(test);

    if (decision === 'promote') {
      await this.db.concludeTest(
        test.id,
        'promoted',
        `Candidate improved: positive feedback ${(test.candidateMetrics.positiveFeedback * 100).toFixed(1)}% vs base ${(test.baseMetrics.positiveFeedback * 100).toFixed(1)}%`,
      );
    } else {
      await this.db.concludeTest(
        test.id,
        'rolled-back',
        `Candidate did not improve sufficiently: positive feedback ${(test.candidateMetrics.positiveFeedback * 100).toFixed(1)}% vs base ${(test.baseMetrics.positiveFeedback * 100).toFixed(1)}%`,
      );
    }
  }

  /** Compare candidate vs base metrics. */
  private evaluateMetrics(test: ABTest): 'promote' | 'rollback' {
    if (test.candidateMetrics.interactions < 10 || test.baseMetrics.interactions < 10) {
      return 'rollback';
    }

    const feedbackImprovement = test.candidateMetrics.positiveFeedback - test.baseMetrics.positiveFeedback;
    const reQueryImprovement = test.baseMetrics.reQueryRate - test.candidateMetrics.reQueryRate;

    // Combined score: weighted average of improvements
    const score = feedbackImprovement * 0.6 + reQueryImprovement * 0.4;

    return score >= this.improvementThreshold ? 'promote' : 'rollback';
  }

  /** Get the currently active test. */
  async getActiveTest(): Promise<ABTest | null> {
    return this.db.getActiveTest();
  }

  /** Get recent test history. */
  async getRecentTests(limit = 10): Promise<ABTest[]> {
    if (this.db.getRecentTests) {
      return this.db.getRecentTests(limit);
    }
    return [];
  }
}

export { defaultMetrics };
