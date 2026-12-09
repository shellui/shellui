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
 * `docusaurus start` has no index. The button then shows a visible note.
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
    });
  }
  return uiLoading;
}

const UNAVAILABLE = 'Search needs a built site: run pnpm docs:build, then pnpm docs:serve';

/** True when the event target edits text, where Ctrl+K kills the line on macOS. */
function isEditing(target) {
  return (
    target instanceof HTMLElement &&
    (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))
  );
}

function isApplePlatform() {
  const platform = navigator.userAgentData?.platform ?? navigator.userAgent;
  return /mac|iphone|ipad|ipod/i.test(platform);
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

  const toggle = useCallback(() => {
    loadUi(bundleUrl)
      .then(() => {
        const modal = modalRef.current;
        if (!modal) return;
        if (modal.isOpen) modal.close();
        else modal.open();
      })
      .catch(() => setUnavailable(true));
  }, [bundleUrl]);

  const preload = useCallback(() => {
    loadUi(bundleUrl).catch(() => {});
  }, [bundleUrl]);

  useEffect(() => {
    setIsMac(isApplePlatform());
    const onKeyDown = (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey || event.key.toLowerCase() !== 'k') {
        return;
      }
      // Close from inside the modal, but leave the shortcut to text fields elsewhere.
      if (!modalRef.current?.isOpen && isEditing(event.target)) {
        return;
      }
      event.preventDefault();
      toggle();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [toggle]);

  // The Component UI styles dark mode only through data-pf-theme="dark" on an ancestor.
  return (
    <div {...(colorMode === 'dark' ? {'data-pf-theme': 'dark'} : {})}>
      <div className={styles.theme}>
        <button
          type="button"
          className={styles.trigger}
          onClick={toggle}
          onPointerEnter={preload}
          onFocus={preload}
          aria-label={unavailable ? 'Search unavailable' : 'Search the docs'}
          aria-describedby={unavailable ? 'search-unavailable' : undefined}
          title={unavailable ? UNAVAILABLE : undefined}>
          <SearchIcon />
          <span className={styles.label}>{unavailable ? 'Search unavailable' : 'Search'}</span>
          <kbd className={styles.hint}>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
        </button>
        {unavailable && (
          <p id="search-unavailable" className={styles.unavailable} role="status">
            {UNAVAILABLE}
          </p>
        )}
        <pagefind-modal ref={modalRef}></pagefind-modal>
      </div>
    </div>
  );
}
