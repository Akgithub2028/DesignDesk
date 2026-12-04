const upload = document.querySelector('[data-media-upload]')
if (upload) {
  const file = upload.querySelector('input[type="file"]')
  const kind = upload.querySelector('select[name="kind"]')
  const name = upload.querySelector('input[name="name"]')
  document.addEventListener('paste', event => {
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
