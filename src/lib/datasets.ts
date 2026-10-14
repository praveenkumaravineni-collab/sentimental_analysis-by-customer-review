import { AspectScore, ReviewRecord, TimeSeriesPoint } from '../types/nlp.ts';

// Clean dataset containers: NO stored or mock reviews.
// Datasets are only populated dynamically by user CSV uploads, direct user inputs, or live URL extraction.
export const PRELOADED_AMAZON_CORPUS: Array<Omit<ReviewRecord, 'id'>> = [];
export const PRELOADED_TWITTER_CORPUS: Array<Omit<ReviewRecord, 'id'>> = [];

export const INITIAL_ASPECT_SCORES: AspectScore[] = [];
export const INITIAL_TIME_SERIES: TimeSeriesPoint[] = [];

