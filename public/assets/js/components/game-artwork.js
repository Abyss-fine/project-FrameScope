// Обложки загружаются напрямую со Steam CDN; при сбое остаётся локальная иллюстрация.
export function mountGameArtwork(image, label, game) {
  const store = game.imageType === 'store';
  image.alt = store ? `Обложка ${game.title} со страницы игры в Steam` : `Иллюстрация-заглушка: ${game.title}`;
  label.textContent = store ? 'Обложка Steam' : 'Иллюстрация';
  image.referrerPolicy = 'no-referrer';
  image.addEventListener('error', () => {
    image.src = game.imageFallback ?? 'assets/images/city-library.svg';
    image.alt = `Иллюстрация-заглушка: ${game.title}`;
    label.textContent = 'Иллюстрация';
  }, { once:true });
  image.src = game.image;
}
