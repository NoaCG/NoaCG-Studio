// An agent's own question to the person. It comes as a form (ACP calls it an elicitation): a message and
// a JSON Schema with one property for each answer. Here it becomes questions with choices, and the
// answers become the form's content again.

const text = (value) => (typeof value === 'string' && value.trim() ? value.trim() : '');
const list = (value) => (Array.isArray(value) ? value : []);

function choicesOf(field) {
  if (field.type === 'boolean') return [{ value: true, name: 'Yes', about: '' }, { value: false, name: 'No', about: '' }];
  const named = [...list(field.oneOf), ...list(field.anyOf)].filter((one) => typeof one?.const === 'string');
  if (named.length) return named.map((one) => ({ value: one.const, name: text(one.title) || one.const, about: text(one.description) }));
  return list(field.enum).filter((value) => typeof value === 'string').map((value, i) => ({ value, name: text(list(field.enumNames)[i]) || value, about: '' }));
}

/**
 * @returns {{ text: string, questions: { id: string, text: string, choices: { value: string|boolean, name: string, about: string }[], many: boolean, own: string|null, number: boolean }[] } | null}
 *   `own` is the field for an answer in the person's own words. Null for a form that cannot be asked here
 */
export function readForm(message, schema) {
  const questions = [];
  for (const [id, field] of Object.entries(schema?.properties ?? {})) {
    // A password or a key is never typed into Creator.
    if (!field || field.format === 'password' || field._meta?.codex?.isSecret) return null;
    const many = field.type === 'array';
    const choices = choicesOf(many ? field.items ?? {} : field);
    const words = !choices.length && field.type === 'string';
    const number = !choices.length && (field.type === 'number' || field.type === 'integer');
    const before = questions.at(-1);
    // Both adapters put a field for the person's own words behind each list of choices.
    if (words && before?.choices.length && !before.own && id.startsWith(`${before.id}_`)) { before.own = id; continue; }
    if (!choices.length && !words && !number) {
      if (list(schema.required).includes(id)) return null;
      continue;
    }
    // One of the two is often only a heading.
    const [title, description] = [text(field.title), text(field.description)];
    questions.push({ id, text: description.length > title.length ? description : title, choices, many, own: words || number ? id : null, number });
  }
  return questions.length ? { text: text(message), questions } : null;
}

/** @param {Record<string, { picks?: number[], own?: string }>} answers by question */
const each = (form, answers) => form.questions.map((question) => {
  const { picks = [], own = '' } = answers?.[question.id] ?? {};
  const picked = question.choices.filter((_, i) => list(picks).includes(i));
  return { question, picked: question.many ? picked : picked.slice(0, 1), own: question.own ? text(own) : '' };
});

/** The number in an answer such as "5 seconds". */
const numberIn = (own) => { const found = /-?\d+([.,]\d+)?/.exec(own.replace(/(?<=\d)\s(?=\d{3}\b)/g, '')); return found && Number(found[0].replace(',', '.')); };

/** Whether an answer has no number where the agent needs one. */
export const lacksNumber = (form, answers) => each(form, answers).some(({ question, own }) => question.number && own && numberIn(own) === null);

/** The answers as the form wants them. What was left open is left out. */
export function contentOf(form, answers) {
  const content = {};
  for (const { question, picked, own } of each(form, answers)) {
    if (picked.length) content[question.id] = question.many ? picked.map((one) => one.value) : picked[0].value;
    if (!own) continue;
    const number = question.number ? numberIn(own) : own;
    if (number !== null) content[question.own] = number;
  }
  return content;
}

/** The answers in words, for the conversation. */
export function answersIn(form, answers) {
  return each(form, answers)
    .map(({ question, picked, own }) => ({ question: question.text || form.text, answer: [...picked.map((one) => one.name), own].filter(Boolean).join(', ') }))
    .filter(({ answer }) => answer);
}
