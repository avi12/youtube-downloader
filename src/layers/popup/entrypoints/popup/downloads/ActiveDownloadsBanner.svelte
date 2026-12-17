<script lang="ts">
  const { countText, scope, onCancelAll }: {
    countText: string;
    scope: string;
    onCancelAll: () => void;
  } = $props();
</script>

<div class="dl-banner" role="status">
  <span class="dl-banner-spinner" aria-hidden="true"></span>
  <span class="dl-banner-body">
    <span class="dl-banner-count">{countText}</span>
    <span class="dl-banner-scope">{scope}</span>
  </span>
  <button
    class="dl-banner-cancel"
    onclick={onCancelAll}
    type="button"
  >
    Cancel all
  </button>
</div>

<style>
  .dl-banner {
    display: flex;
    gap: 10px;
    align-items: center;
    padding: 10px 14px;
    border-radius: 999px;
    background: var(--accent-container);
    color: var(--fg);

    .dl-banner-spinner {
      flex-shrink: 0;
      width: 16px;
      height: 16px;
      border: 2px solid color-mix(in oklab, var(--accent) 30%, transparent);
      border-top-color: var(--accent);
      border-radius: 50%;
      animation: spin 700ms linear infinite;
    }

    .dl-banner-body {
      display: flex;
      flex: 1;
      flex-direction: column;
      gap: 1px;
      min-width: 0;

      .dl-banner-count {
        font-weight: 600;
        font-size: 0.8125rem;
      }

      .dl-banner-scope {
        color: var(--fg-muted);
        font-size: 0.6875rem;
      }
    }

    .dl-banner-cancel {
      flex-shrink: 0;
      padding: 5px 14px;
      border: none;
      border-radius: 20px;
      background: transparent;
      color: var(--fg);
      font-family: inherit;
      font-weight: 600;
      font-size: 0.75rem;
      cursor: pointer;
      transition: background-color 200ms;

      &:hover {
        background: color-mix(in oklab, var(--accent) 18%, transparent);
      }

      &:focus-visible {
        outline: 2px solid var(--accent);
        outline-offset: 2px;
      }
    }
  }

  @keyframes spin {
    to {
      rotate: 360deg;
    }
  }
</style>
