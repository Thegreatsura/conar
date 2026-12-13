const CONTROL_CHARACTERS = /[\p{Cc}\p{Cf}]/gu

export const printable = (text: string) =>
  text.replaceAll(CONTROL_CHARACTERS, '')

export const shortenMiddle = (text: string, max: number) => {
  if (text.length <= max) {
    return text
  }
  const tail = Math.floor((max - 1) / 2)
  return `${text.slice(0, max - 1 - tail)}…${text.slice(-tail)}`
}

export const MAX_LABEL_LENGTH = 100

export const toLabel = (text: string) =>
  printable(text).slice(0, MAX_LABEL_LENGTH)
