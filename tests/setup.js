import '@testing-library/jest-dom';

// jsdom polyfill for HTMLDialogElement methods & scrollTo
if (typeof window !== 'undefined') {
  window.scrollTo = () => {};
  if (typeof HTMLDialogElement !== 'undefined') {
    HTMLDialogElement.prototype.showModal = function showModal() {
      this.open = true;
    };
    HTMLDialogElement.prototype.close = function close() {
      this.open = false;
    };
  }
}
