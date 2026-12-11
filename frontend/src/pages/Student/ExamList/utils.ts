import type { Exam } from '../../../types/exam';

export const EXAM_CARD_COLORS: [string, string][] = [
  ['#1E3F3B', '#2E5A54'],
  ['#C45A2C', '#D6744A'],
  ['#3B666B', '#4F8086'],
  ['#7A634E', '#947B64'],
  ['#246A4D', '#358463'],
  ['#8C4A32', '#A66147'],
];

export type ExamDisplayStatus = 'not_taken' | 'ongoing' | 'finished';

export const getExamDisplayStatus = (
  exam: Pick<Exam, 'student_record_status'>,
): ExamDisplayStatus => {
  if (exam.student_record_status === 'ongoing') return 'ongoing';
  if (
    exam.student_record_status === 'submitted' ||
    exam.student_record_status === 'graded'
  ) {
    return 'finished';
  }
  return 'not_taken';
};

export const getExamCardColor = (title: string): [string, string] => {
  let hash = 0;
  for (let i = 0; i < title.length; i += 1) {
    hash = (hash * 31 + title.charCodeAt(i)) >>> 0;
  }
  return EXAM_CARD_COLORS[hash % EXAM_CARD_COLORS.length];
};
