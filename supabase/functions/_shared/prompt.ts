import { INTERPRET_SCHEMA, LANGUAGE_NAMES, LESSON_END_SCHEMA, LEVELS, LEVEL_TEST_SCHEMA, LISTEN_SCHEMA, PHOTO_SCHEMA, PROMPTS } from './generated/prompts.ts';
import { CONFIG } from './config.ts';

const readingKind = (target: string): string => CONFIG.READING_KIND[target] ?? 'ローマ字';

function fill(tpl: string, vars: Record<string, string>): string {
  return tpl.replace(/\{\{([A-Z_]+)\}\}/g, (_, k) => vars[k] ?? '');
}

export function teacherPromptName(target: string, native: string): string {
  const specific = `teacher.${target}-for-${native}`;
  if (specific in PROMPTS) return specific;
  if (native === CONFIG.DEFAULT_NATIVE_FOR_PLAIN_PROMPT && `teacher.${target}` in PROMPTS) return `teacher.${target}`;
  throw new Error(`unsupported_language_pair:${native}->${target}`);
}

export function buildSystemPrompt(a: { native: string; target: string; profileSummary: string; lessonContext: string }): string {
  const teacher = PROMPTS[teacherPromptName(a.target, a.native)];
  const common = fill(PROMPTS['common'], {
    NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[a.native] ?? a.native,
    TARGET_LANGUAGE_NAME: LANGUAGE_NAMES[a.target] ?? a.target,
    READING_KIND: readingKind(a.target),
    PROFILE_SUMMARY: a.profileSummary || '（まだ要約はありません。初回です）',
    LESSON_CONTEXT: a.lessonContext,
  });
  return `${common}\n\n${teacher}`;
}

export function buildLivePrompt(a: { native: string; target: string; profileSummary: string; lessonContext: string; recent: string }): string {
  const base = buildSystemPrompt(a);
  const live = fill(PROMPTS['live'], { TARGET_LANGUAGE_NAME: LANGUAGE_NAMES[a.target] ?? a.target, NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[a.native] ?? a.native }).trim();
  const recent = a.recent ? `\n\n## ここまでの会話（文字での授業の続きから音声会話に切り替えた場合）\n${a.recent}` : '';
  return `${base}\n\n${live}${recent}`;
}

export function startInstruction(): string {
  return PROMPTS['start-instruction'].trim();
}

export function buildLessonEndPrompt(a: { profileSummary: string; transcriptText: string; native?: string }): string {
  const native = a.native ?? CONFIG.DEFAULT_NATIVE_FOR_PLAIN_PROMPT;
  return fill(PROMPTS['lesson-end'], {
    NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[native] ?? native,
    SCHEMA: JSON.stringify(LESSON_END_SCHEMA),
    PROFILE_SUMMARY: a.profileSummary || '（なし）',
    TRANSCRIPT: a.transcriptText,
  });
}

export function buildTranscribePrompt(a: { native: string; target: string }): string {
  return fill(PROMPTS['transcribe'], {
    NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[a.native] ?? a.native,
    TARGET_LANGUAGE_NAME: LANGUAGE_NAMES[a.target] ?? a.target,
  }).trim();
}

export function buildLevelTestPrompt(a: { native: string; target: string; level: number; levelName: string; canDo: string; vocab: string }): string {
  return fill(PROMPTS['level-test'], {
    NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[a.native] ?? a.native,
    TARGET_LANGUAGE_NAME: LANGUAGE_NAMES[a.target] ?? a.target,
    READING_KIND: readingKind(a.target),
    LEVEL: String(a.level), LEVEL_NAME: a.levelName, CAN_DO: a.canDo,
    SCHEMA: JSON.stringify(LEVEL_TEST_SCHEMA), VOCAB: a.vocab || '（まだ記録がありません。このレベルの目標から基本的な語を出題する）',
  });
}

export function buildListenPrompt(a: { native: string; target: string; level: number; levelName: string; canDo: string; context: string }): string {
  return fill(PROMPTS['listen'], {
    NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[a.native] ?? a.native,
    TARGET_LANGUAGE_NAME: LANGUAGE_NAMES[a.target] ?? a.target,
    READING_KIND: readingKind(a.target),
    LEVEL: String(a.level), LEVEL_NAME: a.levelName, CAN_DO: a.canDo,
    COUNT: String(LISTEN_SCHEMA.properties.questions.minItems),
    SCHEMA: JSON.stringify(LISTEN_SCHEMA), CONTEXT: a.context,
  });
}

export function buildInterpretPrompt(a: { native: string; target: string; direction: 'listen' | 'speak' }): string {
  const nn = LANGUAGE_NAMES[a.native] ?? a.native, tn = LANGUAGE_NAMES[a.target] ?? a.target;
  const dir = a.direction === 'speak'
    ? `話されているのは主に${nn}。${tn}に訳す。`
    : `話されているのは主に${tn}。${nn}に訳す。`;
  return fill(PROMPTS['interpret'], { DIRECTION_TEXT: dir, READING_KIND: readingKind(a.target), OUT_LANGUAGE_NAME: a.direction === 'speak' ? tn : nn, NATIVE_LANGUAGE_NAME: nn, TARGET_LANGUAGE_NAME: tn });
}

export function buildPhotoPrompt(a: { native: string; target: string }): string {
  return fill(PROMPTS['photo'], { NATIVE_LANGUAGE_NAME: LANGUAGE_NAMES[a.native] ?? a.native, TARGET_LANGUAGE_NAME: LANGUAGE_NAMES[a.target] ?? a.target,
    READING_KIND: readingKind(a.target), MAX_ITEMS: String(CONFIG.LIMITS.PHOTO_MAX_ITEMS) });
}

export { INTERPRET_SCHEMA, LESSON_END_SCHEMA, LEVELS, LEVEL_TEST_SCHEMA, LISTEN_SCHEMA, PHOTO_SCHEMA };
