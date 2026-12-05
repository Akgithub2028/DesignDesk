export const editorId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/

export function isEditorId(value: unknown): value is string {
  return typeof value === 'string' && editorId.test(value)
}
