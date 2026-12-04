const upload = document.querySelector('[data-media-upload]')
if (upload) {
  const file = upload.querySelector('input[type="file"]')
  const kind = upload.querySelector('select[name="kind"]')
  const name = upload.querySelector('input[name="name"]')
  const designFile = document.querySelector('[data-design-import] input[type="file"]')
  document.addEventListener('paste', event => {
    if (designFile && event.target === designFile) {
      const design = [...(event.clipboardData?.files ?? [])].find(candidate =>
        candidate.type === 'image/svg+xml' || (designFile.accept.includes('.pdf') && candidate.type === 'application/pdf'))
      if (!design) return
      event.preventDefault()
      const transfer = new DataTransfer()
      transfer.items.add(design)
      designFile.files = transfer.files
      return
    }
    const image = [...(event.clipboardData?.files ?? [])].find(candidate => ['image/png', 'image/svg+xml'].includes(candidate.type))
    if (!image || !file || !kind || !name) return
    event.preventDefault()
    const transfer = new DataTransfer()
    transfer.items.add(image)
    file.files = transfer.files
    kind.value = 'image'
    if (!name.value) name.value = 'Pasted image'
    name.focus()
  })
}
