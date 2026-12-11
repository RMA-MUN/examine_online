import { describe, expect, it } from 'vitest';
import { NAV_ITEMS, filterByRole } from './navigation';

describe('navigation', () => {
  it('学生看不到阅卷/监控/题库/管理', () => {
    const keys = filterByRole(NAV_ITEMS, 'student').map((i) => i.key);
    expect(keys).toContain('overview');
    expect(keys).toContain('student-exam');
    expect(keys).not.toContain('grading');
    expect(keys).not.toContain('proctoring');
    expect(keys).not.toContain('question-bank');
    expect(keys).not.toContain('admin');
  });
  it('admin 看到除学生专属项外的全部菜单', () => {
    const adminKeys = filterByRole(NAV_ITEMS, 'admin').map((i) => i.key);
    const expected = NAV_ITEMS.filter((i) => i.roles.includes('admin')).map((i) => i.key);
    expect(adminKeys).toEqual(expected);
    expect(adminKeys).not.toContain('my-records');
  });

  it('学生能看到我的成绩，教师不能', () => {
    const studentKeys = filterByRole(NAV_ITEMS, 'student').map((i) => i.key);
    const teacherKeys = filterByRole(NAV_ITEMS, 'teacher').map((i) => i.key);
    expect(studentKeys).toContain('my-records');
    expect(teacherKeys).not.toContain('my-records');
  });

  it('教师与管理员能看到课程管理，学生不能', () => {
    expect(filterByRole(NAV_ITEMS, 'teacher').map((i) => i.key)).toContain('courses');
    expect(filterByRole(NAV_ITEMS, 'admin').map((i) => i.key)).toContain('courses');
    expect(filterByRole(NAV_ITEMS, 'student').map((i) => i.key)).not.toContain('courses');
  });
});
