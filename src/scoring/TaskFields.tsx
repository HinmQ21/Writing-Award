import ChoiceSelect from './ChoiceSelect';
import { allowedCategories, normalizeCategory, TASK_TYPES } from './types';
import type { CategorySelection, TaskType } from './types';

export const TASK_LABELS: Record<TaskType, string> = {
  academic_task_1: 'Academic · Task 1', academic_task_2: 'Academic · Task 2',
  general_task_1: 'General Training · Task 1', general_task_2: 'General Training · Task 2',
};
export const CATEGORY_LABELS: Record<string, string> = {
  bar_chart: 'Bar chart', pie_chart: 'Pie chart', process: 'Process', map: 'Map', line_graph: 'Line chart', table: 'Data table', mixed_chart: 'Mixed charts',
  advantages_disadvantages: 'Pros & cons', causes: 'Causes', effects_solutions: 'Impact & solutions', discussion: 'Discussion', opinion: 'Opinion', mixed: 'Multiple requirements', other: 'Other type',
};

export default function TaskFields({ taskType, category, onTaskChange, onCategoryChange, task }: {
  taskType: TaskType; category?: CategorySelection; onTaskChange: (type: TaskType) => void;
  onCategoryChange: (category: CategorySelection) => void; task?: 1 | 2;
}) {
  const options = task ? TASK_TYPES.filter(type => type.endsWith(`_${task}`)) : TASK_TYPES;
  return <div className="scoring-selects">
    <ChoiceSelect label={task ? 'Exam type' : 'Task type'} value={taskType} onChange={value => onTaskChange(value as TaskType)}
      options={options.map(value => ({
        value, label: TASK_LABELS[value],
        description: value.endsWith('_2') ? 'Essay · Suggested 250+ words' : value === 'general_task_1' ? 'Letter · Suggested 150+ words' : 'Chart/Visual description · Suggested 150+ words',
      }))} />
    {taskType === 'general_task_1' ? <div className="scoring-field">Prompt type<span className="scoring-letter-label">Letter writing · Requirements detected automatically</span></div>
      : <ChoiceSelect label="Prompt type" value={normalizeCategory(taskType, category) || 'auto'} onChange={value => onCategoryChange(value as CategorySelection)}
        options={[{ value: 'auto', label: 'Auto-detect', description: 'Let AI analyze requirements from the original prompt' }, ...allowedCategories(taskType).map(value => ({ value, label: CATEGORY_LABELS[value] }))]} />}
  </div>;
}
