export type QuestionType = 'single' | 'multiple' | 'judge' | 'blank' | 'essay';

export interface RubricItem {
  criterion_id: string;
  criterion: string;
  points: number;
}

export interface Question {
  id: number;
  exam_id: number;
  type: QuestionType;
  content: string;
  options?: string[] | null;
  answer?: string | null;
  score: number;
  sort_order: number;
  created_at: string;
  grading_rubric?: RubricItem[] | null;
}

export interface QuestionInput {
  type: QuestionType;
  content: string;
  answer?: string | null;
  score: number;
  sort_order: number;
  options?: string[] | null;
  grading_rubric?: RubricItem[] | null;
}

// 考试编辑页"添加题目"表单值
export interface QuestionFormValues {
  type: QuestionType;
  content: string;
  answer?: string;
  score: number;
  options?: string[];
  grading_rubric?: RubricItem[];
}

export interface QuestionQuery {
  page?: number;
  page_size?: number;
}

export interface ImportError {
  row: number;
  type: string;
  content_preview: string;
  field: string;
  current_value: string;
  error: string;
  expected: string;
}

export interface ImportResult {
  imported_count: number;
  summary: {
    total: number;
    type_counts: Record<string, number>;
  };
  questions: Question[];
}

export interface ImportErrorResponse {
  code: number;
  message: string;
  data: {
    errors: ImportError[];
  };
}
