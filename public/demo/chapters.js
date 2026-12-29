const video = document.querySelector('video')
const chapters = document.querySelector('nav')
for (const button of chapters.querySelectorAll('button')) {
  button.addEventListener('click', () => {
    video.currentTime = Number(button.dataset.start)
    video.play().catch(() => video.focus())
  })
}
chapters.hidden = false
