/** What stands before a letter when a shortcut is named: ⌘ on a Mac, Ctrl+ elsewhere. The keys accept both. */
export const COMMAND = typeof navigator !== 'undefined' && /mac/i.test(navigator.platform) ? '⌘' : 'Ctrl+';
