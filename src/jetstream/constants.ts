export const JETSTREAM_MODULE_OPTIONS = Symbol('JETSTREAM_MODULE_OPTIONS');
export const JETSTREAM_CONNECTION = Symbol('JETSTREAM_CONNECTION');
export const CONSUMER_METADATA = 'vritti:jetstream-consumer';

export const EVENTS_STREAM = 'EVENTS';
export const TERMINATED_STREAM = 'EVENTS_TERMINATED';
export const TERMINATED_SUBJECT_PREFIX = 'terminated';

export const DEFAULT_RETRY_DELAYS_MS: readonly number[] = [5_000, 30_000, 120_000, 600_000, 1_800_000, 3_600_000];
export const DEFAULT_MAX_DELIVER = DEFAULT_RETRY_DELAYS_MS.length + 1;
export const DEFAULT_ACK_WAIT_MS = 30_000;
export const DEFAULT_MAX_ACK_PENDING = 100;
// Handlers run one message at a time, and a message merely queued behind another still has its AckWait
// clock running with nothing to signal progress on its behalf — so anything above 1 redelivers under load
export const DEFAULT_MAX_MESSAGES = 1;
