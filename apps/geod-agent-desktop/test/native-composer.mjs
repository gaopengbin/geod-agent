// Feed the same plain text paste handler as the desktop without stealing focus
// from another application. Do not overwrite a user's nonempty draft.
export async function submitComposer(evaluate, text) {
  await evaluate(`(async () => {
    const field = document.querySelector('[data-native-chat-prompt-editor][contenteditable=true]')
    if (!field?.getClientRects().length) throw new Error('Open an editable conversation first')
    if (field.textContent) throw new Error('Test requires an empty composer')
    const prompt = ${JSON.stringify(text)}
    const data = new DataTransfer()
    data.setData('text/plain', prompt)
    field.dispatchEvent(new ClipboardEvent('paste', {clipboardData:data, bubbles:true, cancelable:true}))
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const value = [...field.querySelectorAll('p')].map(p => p.textContent).join('\\n')
    if (value !== prompt.replace(/\\r\\n?/g, '\\n') || !field.isConnected) throw new Error('Composer did not accept the test prompt')
    field.closest('form').requestSubmit()
  })()`)
}
