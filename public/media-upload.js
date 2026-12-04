const upload = document.querySelector('[data-media-upload]')
if (upload) {
  const file = upload.querySelector('input[type="file"]')
  const kind = upload.querySelector('select[name="kind"]')
  const name = upload.querySelector('input[name="name"]')
  document.addEventListener('paste', event => {
    const png = [...(event.clipboardData?.files ?? [])].find(candidate => candidate.type === 'image/png')
    if (!png || !file || !kind || !name) return
    event.preventDefault()
    const transfer = new DataTransfer()
    transfer.items.add(png)
    file.files = transfer.files
    kind.value = 'image'
    if (!name.value) name.value = 'Pasted image'
    name.focus()
  })
}
