import React, {useCallback, useEffect, useRef, useState} from 'react';
import {useColorMode} from '@docusaurus/theme-common';
import useBaseUrl from '@docusaurus/useBaseUrl';
import styles from './styles.module.css';

/**
 * Search for the docs site, powered by Pagefind.
 *
 * `pagefind --site build` runs after `docusaurus build` and writes the index and
 * the Component UI to `build/pagefind/`. Nothing is loaded until the reader
 * hovers, focuses, or clicks the button, or presses Ctrl+K or Cmd+K.
 * `docusaurus start` has no index, so the button explains that.
 */

let uiLoading;

/** Load the Pagefind Component UI once. Resolves when `<pagefind-modal>` is defined. */
function loadUi(bundleUrl) {
  if (!uiLoading) {
    uiLoading = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = `${bundleUrl}pagefind-component-ui.css`;
      document.head.appendChild(css);
      const script = document.createElement('script');
      script.type = 'module';
      script.src = `${bundleUrl}pagefind-component-ui.js`;
      script.onload = () => resolve(customElements.whenDefined('pagefind-modal'));
      script.onerror = () => reject(new Error('Pagefind bundle not found'));
      document.head.appendChild(script);
    }).catch((error) => {
      uiLoading = undefined;
      throw error;
    });
  }
  return uiLoading;
}

function SearchIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 20 20" aria-hidden="true">
      <path
        d="M14.386 14.386l4.088 4.088-4.088-4.088A7.533 7.533 0 1 1 3.733 3.733a7.533 7.533 0 0 1 10.653 10.653z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export default function SearchBar() {
  const {colorMode} = useColorMode();
  const bundleUrl = useBaseUrl('/pagefind/');
  const modalRef = useRef(null);
  const [unavailable, setUnavailable] = useState(false);
  const [isMac, setIsMac] = useState(false);

  const open = useCallback(() => {
    loadUi(bundleUrl)
      .then(() => modalRef.current?.open())
      .catch(() => setUnavailable(true));
  }, [bundleUrl]);

  const preload = useCallback(() => {
    loadUi(bundleUrl).catch(() => setUnavailable(true));
  }, [bundleUrl]);

  useEffect(() => {
    setIsMac(/Mac|iPhone|iPad/.test(navigator.platform));
    const onKeyDown = (event) => {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        open();
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [open]);

  // The Component UI styles dark mode only through data-pf-theme="dark" on an ancestor.
  return (
    <div {...(colorMode === 'dark' ? {'data-pf-theme': 'dark'} : {})}>
      <div className={styles.theme}>
        <button
          type="button"
          className={styles.trigger}
          onClick={open}
          onPointerEnter={preload}
          onFocus={preload}
          aria-label="Search the docs"
          title={
            unavailable
              ? 'Search needs a built site: run pnpm docs:build, then pnpm docs:serve'
              : undefined
          }>
          <SearchIcon />
          <span className={styles.label}>Search</span>
          <kbd className={styles.hint}>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        <pagefind-modal ref={modalRef}></pagefind-modal>
      </div>
    </div>
  );
}
