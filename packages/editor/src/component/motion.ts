// Shipped with MARKDOWN_EDITOR_CSS, including when the host installs it manually.
// Leave text, selections, scrolling and picker hit testing at their final geometry.
export const EDITOR_MOTION_CSS = `
@media (prefers-reduced-motion: no-preference) {
  .jot-editor-toolbar__button,
  .jot-editor-toolbar__picker button,
  .jot-image-preview-trigger,
  .jot-image-preview button {
    transition: background-color var(--jot-motion-control, 80ms) var(--jot-motion-easing, ease-out);
  }
  .jot-editor-toolbar__picker:popover-open,
  .jot-editor-toolbar__status:not(:empty) {
    animation: jot-editor-reveal var(--jot-motion-popup, 100ms) var(--jot-motion-easing, ease-out);
  }
  @keyframes jot-editor-reveal {
    from { opacity: .8; }
  }
}
`;
