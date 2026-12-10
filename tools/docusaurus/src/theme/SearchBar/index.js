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
 * `docusaurus start` has no index. The button then shows a note.
 */

let uiLoading;

/** Load the Pagefind Component UI once. Resolves when `<pagefind-modal>` is defined. */
function loadUi(bundleUrl) {
  if (!uiLoading) {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = `${bundleUrl}pagefind-component-ui.css`;
    const script = document.createElement('script');
    script.type = 'module';
    script.src = `${bundleUrl}pagefind-component-ui.js`;
    document.head.append(css, script);
    uiLoading = new Promise((resolve, reject) => {
      script.onload = () => resolve(customElements.whenDefined('pagefind-modal'));
      script.onerror = () => reject(new Error('Pagefind bundle not found'));
    }).catch((error) => {
      // Drop the failed tags so a later interaction can retry without a reload.
      css.remove();
      script.remove();
      uiLoading = undefined;
      throw error;
    });
  }
  return uiLoading;
}

const IS_DEV = process.env.NODE_ENV === 'development';
const UNAVAILABLE_TEXT = 'Search is unavailable right now';
const UNAVAILABLE_DEV_HINT = 'Search needs a built site: run pnpm docs:build, then pnpm docs:serve';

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
    <svg width="18" height="18" viewBox="0 0 20 20" aria-hidden="true">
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
  const [announcement, setAnnouncement] = useState('');
  const [isMac, setIsMac] = useState(false);

  const toggle = useCallback(() => {
    loadUi(bundleUrl)
      .then(() => {
        const modal = modalRef.current;
        if (!modal) return;
        setUnavailable(false);
        if (modal.isOpen) modal.close();
        else modal.open();
      })
      .catch(() => setUnavailable(true));
  }, [bundleUrl]);

  const preload = useCallback(() => {
    loadUi(bundleUrl).catch(() => {});
  }, [bundleUrl]);

  // The status region is rendered empty. Set its text after paint so screen
  // readers announce the change.
  useEffect(() => {
    if (!unavailable) {
      setAnnouncement('');
      return undefined;
    }
    const frame = requestAnimationFrame(() => setAnnouncement(UNAVAILABLE_TEXT));
    return () => cancelAnimationFrame(frame);
  }, [unavailable]);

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
    <div
      className={`navbar__search ${styles.searchBar}`}
      {...(colorMode === 'dark' ? {'data-pf-theme': 'dark'} : {})}>
      <button
        type="button"
        className={styles.trigger}
        onClick={toggle}
        onPointerEnter={preload}
        onFocus={preload}
        aria-label={unavailable ? 'Search unavailable' : 'Search the docs'}>
        <SearchIcon />
        <span className={styles.label}>Search</span>
        <kbd className={styles.hint}>{isMac ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      <div className={styles.status} role="status">
        {announcement && (
          <div className={styles.note}>
            <p>{announcement}</p>
            {IS_DEV && <p className={styles.devHint}>{UNAVAILABLE_DEV_HINT}</p>}
          </div>
        )}
      </div>
      <pagefind-modal ref={modalRef}></pagefind-modal>
    </div>
  );
}
