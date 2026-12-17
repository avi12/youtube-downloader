<script lang="ts">
  import downloadIcon from "@/layers/popup/entrypoints/popup/icons/download.svg?raw";
  import openInNewIcon from "@/layers/popup/entrypoints/popup/icons/open-in-new.svg?raw";
  import { bindDownloadAccessors, getVideoStatusLabel } from "./active-downloads-helpers";
  import DownloadItem from "./DownloadItem.svelte";
  import RecentDownloadItem from "./recent/RecentDownloadItem.svelte";
  import { isActiveFromCurrentTab, isRecentFromCurrentTab } from "./youtube-tab";
  import type { DownloadProgressEntry, RecentDownloadEntry, VideoDetail, VideoQueueItem } from "@/types";
  import { SvelteMap } from "svelte/reactivity";

  interface Props {
    isFFmpegReady: boolean;
    videoDownloads: VideoQueueItem[];
    musicList: string[];
    videoOnlyList: string[];
    videoDetails: Record<string, VideoDetail>;
    statusProgress: Record<string, DownloadProgressEntry>;
    percentFormatter: Intl.NumberFormat;
    currentTabId?: number;
    currentSourceUrl?: string;
    recentDownloads: RecentDownloadEntry[];
    now: number;
    pendingFormatChangeId: string | null;
    onCancel: (videoIds: string[]) => void;
    onShowRecentInFolder: (entry: RecentDownloadEntry) => void;
    onChangeFormat: (entry: RecentDownloadEntry) => void;
    onRemoveRecent: (entry: RecentDownloadEntry) => void;
  }

  const {
    isFFmpegReady, videoDownloads, musicList, videoOnlyList,
    videoDetails, statusProgress, percentFormatter, currentTabId, currentSourceUrl,
    recentDownloads, now, pendingFormatChangeId,
    onCancel, onShowRecentInFolder, onChangeFormat, onRemoveRecent
  }: Props = $props();

  const accessors = $derived(
    bindDownloadAccessors({
      statusProgress,
      videoDetails,
      percentFormatter
    })
  );

  interface ZipGroup {
    playlistId: string;
    playlistTitle: string;
    videoIds: string[];
  }

  interface Partition {
    zipGroups: ZipGroup[];
    individualIds: string[];
    recent: RecentDownloadEntry[];
  }

  const videoDownloadIndex = $derived(
    new Map(videoDownloads.map((item, i) => [item.videoId, i] as const))
  );

  const allActiveIds = $derived([
    ...videoDownloads.map(item => item.videoId),
    ...musicList,
    ...videoOnlyList
  ]);

  function isActiveInThisTab(videoId: string) {
    return isActiveFromCurrentTab({
      videoId,
      detail: videoDetails[videoId],
      currentTab: {
        currentTabId,
        currentSourceUrl
      }
    });
  }

  function isRecentInThisTab(entry: RecentDownloadEntry) {
    return isRecentFromCurrentTab({
      entry,
      currentTab: {
        currentTabId,
        currentSourceUrl
      }
    });
  }

  function partitionActive({ videoIds, recent }: { videoIds: string[]; recent: RecentDownloadEntry[] }) {
    const zipGroups = new SvelteMap<string, ZipGroup>();
    const individualIds: string[] = [];

    for (const id of videoIds) {
      const detail = videoDetails[id];
      const playlistId = detail?.playlistId;
      const playlistTitle = detail?.playlistTitle;
      if (playlistId && playlistTitle) {
        const group = zipGroups.get(playlistId);
        if (group) {
          group.videoIds.push(id);
          continue;
        }

        zipGroups.set(playlistId, {
          playlistId,
          playlistTitle,
          videoIds: [id]
        });
        continue;
      }

      individualIds.push(id);
    }

    return {
      zipGroups: [...zipGroups.values()],
      individualIds,
      recent
    };
  }

  const thisTabIds = $derived(allActiveIds.filter(isActiveInThisTab));
  const otherIds = $derived(allActiveIds.filter(id => !isActiveInThisTab(id)));

  const thisTabRecent = $derived(recentDownloads.filter(isRecentInThisTab));

  const thisTab = $derived(
    partitionActive({
      videoIds: thisTabIds,
      recent: thisTabRecent 
    })
  );
  const otherTabs = $derived(
    partitionActive({
      videoIds: otherIds,
      recent: [] 
    })
  );

  const thisTabCount = $derived(thisTab.individualIds.length + thisTab.zipGroups.length + thisTab.recent.length);
  const otherTabsCount = $derived(otherTabs.individualIds.length + otherTabs.zipGroups.length);

  function videoStatusLabel(videoId: string) {
    const i = videoDownloadIndex.get(videoId);
    if (i === undefined) {
      return null;
    }

    if (accessors.progress(videoId) !== null) {
      return null;
    }

    return getVideoStatusLabel({
      i,
      isFFmpegReady
    });
  }
</script>

{#snippet renderCard(videoId: string, showTabActions: boolean)}
  {@const detail = accessors.detail(videoId)}
  {@const entry = accessors.entry(videoId)}
  <DownloadItem
    bytesPerSecond={entry?.bytesPerSecond}
    channel={detail?.channel}
    downloadedBytes={entry?.downloadedBytes}
    filename={accessors.filename(videoId)}
    lengthSeconds={detail?.lengthSeconds}
    oncancel={() => onCancel([videoId])}
    progress={accessors.progress(videoId)}
    progressLabel={accessors.label(videoId)}
    quality={accessors.quality(videoId)}
    {showTabActions}
    sourceUrl={detail?.sourceUrl}
    statusLabel={videoStatusLabel(videoId)}
    tabId={detail?.tabId}
    thumbnailUrl={detail?.thumbnailUrl}
    title={detail?.title}
    totalBytes={entry?.totalBytes}
    {videoId}
  />
{/snippet}

{#snippet videoList(videoIds: string[], showTabActions: boolean, label?: string)}
  <ul class="download-list" aria-label={label}>
    {#each videoIds as videoId (videoId)}
      <li class="download-item">
        {@render renderCard(videoId, showTabActions)}
      </li>
    {/each}
  </ul>
{/snippet}

{#snippet renderSectionBody(partition: Partition, showTabActions: boolean)}
  {#each partition.zipGroups as group (group.playlistId)}
    <div class="zip-group">
      <span class="zip-group-label" data-tooltip="{group.playlistTitle}.zip">
        → {group.playlistTitle}.zip
      </span>
      {@render videoList(group.videoIds, showTabActions, `Videos in ${group.playlistTitle}.zip`)}
    </div>
  {/each}

  {#if partition.individualIds.length > 0}
    {@render videoList(partition.individualIds, showTabActions)}
  {/if}

  {#if partition.recent.length > 0}
    <ul class="recent-list" aria-label="Recent downloads from this tab">
      {#each partition.recent as entry (entry.id)}
        <li>
          <RecentDownloadItem
            {entry}
            isFormatDialogOpen={entry.id === pendingFormatChangeId}
            {now}
            onChangeFormat={() => onChangeFormat(entry)}
            onRemove={() => onRemoveRecent(entry)}
            onShowInFolder={() => onShowRecentInFolder(entry)}
            showOpenInNew={showTabActions}
          />
        </li>
      {/each}
    </ul>
  {/if}
{/snippet}

{#snippet tabSection(section: { id: string; icon: string; title: string; count: number; partition: Partition; showTabActions: boolean })}
  {#if section.count > 0}
    <section aria-labelledby={section.id}>
      <header class="section-header">
        <h2 id={section.id} class="section-title">
          <span class="section-icon" aria-hidden="true">{@html section.icon}</span>
          {section.title}
          <span class="section-count">{section.count}</span>
        </h2>
      </header>
      <div class="section-body">
        {@render renderSectionBody(section.partition, section.showTabActions)}
      </div>
    </section>
  {/if}
{/snippet}

{@render tabSection({ id: "this-tab-heading", icon: downloadIcon, title: "This tab", count: thisTabCount, partition: thisTab, showTabActions: false })}
{@render tabSection({ id: "other-tabs-heading", icon: openInNewIcon, title: "Other tabs", count: otherTabsCount, partition: otherTabs, showTabActions: true })}

<style>
  .section-header {
    position: sticky;
    inset-block-start: 0;
    z-index: 2;
    display: flex;
    justify-content: space-between;
    align-items: center;
    margin-inline: -16px;
    padding: 8px 16px;
    background: var(--bg);

    .section-title {
      display: flex;
      gap: 8px;
      align-items: center;
      margin: 0;
      color: var(--fg-muted);
      font-weight: 600;
      font-size: 0.75rem;
      letter-spacing: 0.06em;
      text-transform: uppercase;

      .section-icon {
        display: inline-flex;
        justify-content: center;
        align-items: center;
        color: var(--fg-muted);

        :global(svg) {
          width: 16px;
          height: 16px;
        }
      }

      .section-count {
        display: inline-flex;
        justify-content: center;
        align-items: center;
        min-width: 18px;
        height: 18px;
        padding: 0 6px;
        border-radius: 9px;
        background: var(--surface-high);
        color: var(--fg);
        font-weight: 700;
        font-size: 0.6875rem;
        letter-spacing: 0;
        text-transform: none;
      }
    }
  }

  .section-body {
    display: flex;
    flex-direction: column;
    gap: 8px;
  }

  .zip-group {
    display: flex;
    flex-direction: column;
    gap: 4px;
    padding: 8px;
    border: 1px solid var(--border);
    border-radius: 16px;

    .zip-group-label {
      overflow: hidden;
      padding: 0 4px;
      color: var(--fg-subtle);
      font-size: 0.6875rem;
      text-overflow: ellipsis;
      white-space: nowrap;
    }
  }

  .download-list,
  .recent-list {
    display: flex;
    flex-direction: column;
    gap: 6px;
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .download-item {
    display: block;
  }
</style>
