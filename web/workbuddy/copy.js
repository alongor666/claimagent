const copyButton = document.getElementById("copy-prompt");
const prompt = document.getElementById("workbuddy-prompt");
const status = document.getElementById("copy-status");

copyButton.hidden = false;
copyButton.addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(prompt.textContent.trim());
    status.classList.remove("is-fallback");
    status.textContent = "指令已复制";
  } catch {
    const selection = window.getSelection();
    const range = document.createRange();
    range.selectNodeContents(prompt);
    selection.removeAllRanges();
    selection.addRange(range);
    status.classList.add("is-fallback");
    status.textContent = "已选中指令，请手动复制";
  }
});
