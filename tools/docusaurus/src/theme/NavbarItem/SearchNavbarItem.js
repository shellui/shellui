import React from 'react';
import SearchBar from '@theme/SearchBar';

/**
 * Navbar item of type `search`. Unlike the Docusaurus default, it also renders
 * on mobile, as an icon button in the right group, left of the sidebar toggle.
 * The mobile sidebar lists navbar items with `mobile`, and skips search there.
 */
export default function SearchNavbarItem({mobile}) {
  if (mobile) {
    return null;
  }
  return <SearchBar />;
}
