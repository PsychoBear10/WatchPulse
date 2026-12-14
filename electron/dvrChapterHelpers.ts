export function normalizeRoomSubjectForChapter(raw?: string): string {
  return String(raw || '')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface LiveChapterTransitionInput {
  offsetSec: number;
  prevSubject?: string;
  nextSubject?: string;
  prevShowType?: string;
  nextShowType?: string;
  lastGoalChapterAtSec: number;
  lastShowChapterAtSec: number;
}

export interface LiveChapterTransitionResult {
  marker?: {
    kind: 'goal_change' | 'show_change';
    label: string;
    description?: string;
  };
  nextSubject?: string;
  nextShowType?: string;
  nextGoalChapterAtSec: number;
  nextShowChapterAtSec: number;
}

/**
 * Emits a chapter marker when live room show status changes (rate-limited >= 60s)
 * or when roomSubject updates meaningfully (rate-limited >= 180s).
 */
export function detectLiveChapterTransition(
  input: LiveChapterTransitionInput
): LiveChapterTransitionResult {
  const normPrevShow = (input.prevShowType || 'public').trim().toLowerCase();
  const normNextShow = (input.nextShowType || 'public').trim().toLowerCase();
  const normPrevSub = normalizeRoomSubjectForChapter(input.prevSubject);
  const normNextSub = normalizeRoomSubjectForChapter(input.nextSubject);

  let nextGoalAt = input.lastGoalChapterAtSec;
  let nextShowAt = input.lastShowChapterAtSec;

  if (
    input.prevShowType !== undefined &&
    normNextShow !== normPrevShow &&
    input.offsetSec - input.lastShowChapterAtSec >= 60
  ) {
    nextShowAt = input.offsetSec;
    return {
      marker: {
        kind: 'show_change',
        label: `Show: ${normNextShow.toUpperCase()}`,
        description: `Transitioned from ${normPrevShow} to ${normNextShow}`,
      },
      nextSubject: normNextSub || input.prevSubject,
      nextShowType: normNextShow,
      nextGoalChapterAtSec: nextGoalAt,
      nextShowChapterAtSec: nextShowAt,
    };
  }

  if (
    input.prevSubject !== undefined &&
    normNextSub.length >= 6 &&
    normNextSub.toLowerCase() !== normPrevSub.toLowerCase() &&
    input.offsetSec - input.lastGoalChapterAtSec >= 180
  ) {
    nextGoalAt = input.offsetSec;
    const clipped =
      normNextSub.length > 72 ? `${normNextSub.slice(0, 69).trim()}...` : normNextSub;
    return {
      marker: {
        kind: 'goal_change',
        label: `Goal: ${clipped}`,
        description: normNextSub,
      },
      nextSubject: normNextSub,
      nextShowType: normNextShow,
      nextGoalChapterAtSec: nextGoalAt,
      nextShowChapterAtSec: nextShowAt,
    };
  }

  return {
    nextSubject: normNextSub || input.prevSubject,
    nextShowType: normNextShow,
    nextGoalChapterAtSec: nextGoalAt,
    nextShowChapterAtSec: nextShowAt,
  };
}
