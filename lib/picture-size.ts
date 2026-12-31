/**
 * Which of the server's sizes suits a place `css` pixels wide. One up to a seventh too small looks the
 * same there and is a quarter of the data. "Use less data" takes the
 * smallest.
 */
export function pictureWidth(css: number, ratio: number, less: boolean) {
  const need = less ? 0 : css * Math.min(ratio, 2)
  return need <= 415 ? 360 : need <= 830 ? 720 : 1080
}
