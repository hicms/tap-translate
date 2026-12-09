// Failures of the image pipeline that are not tied to one module; kept apart so pages can name them without loading the OCR.

export class NoTextError extends Error {
  constructor() {
    super('image: no text found');
    this.name = 'NoTextError';
  }
}

export class UnsupportedLanguageError extends Error {
  constructor(readonly language: string) {
    super(`ocr: unsupported language ${language}`);
    this.name = 'UnsupportedLanguageError';
  }
}
