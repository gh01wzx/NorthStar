import { reviewText } from '../../src/shared/review-text.ts';

export const { percent, clockText, dayText, monthText, amountText, rangeText, highlightText, changeText, comparedText, rateText,
  findingText, findingRange, stateText, timesText, periodText, barLabels, againstText, analysisLine, habitNotes, conclusion } = reviewText(() => document.documentElement.lang);
