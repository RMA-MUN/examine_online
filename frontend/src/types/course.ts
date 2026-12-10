export interface Course {
  id: number;
  name: string;
  description?: string | null;
  teacher_id: number;
  teacher_name?: string | null;
  created_at: string;
}

export interface CourseInput {
  name: string;
  description?: string;
  teacher_id?: number;
}
