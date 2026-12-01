export const useFormData = (data: Record<string, any>): FormData => {
  const formData = new FormData()

  for (const [key, value] of Object.entries(data)) {
    if (value === null || value === undefined || value === '') continue
    if (Array.isArray(value) && value.length === 0) continue

    if (Array.isArray(value)) {
      value.forEach(item => formData.append(key, item instanceof File ? item : String(item)))
    } else {
      formData.append(key, value instanceof File ? value : String(value))
    }
  }

  return formData
}
