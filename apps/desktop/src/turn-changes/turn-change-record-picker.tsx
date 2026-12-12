import type { ReactElement } from 'react';
import type { TurnChangeSummary } from '@piwin/contracts';
import { Button, DropdownMenu, DropdownMenuItem } from '@piwin/ui-kit';
import { IconChevronDown } from '../tool-cards/shell-icons.js';

export function TurnChangeRecordPicker(props: {
  records: readonly TurnChangeSummary[];
  selectedId: string;
  onSelect: (changeSetId: string) => void;
  locale: 'zh-CN' | 'en';
}): ReactElement {
  const zh = props.locale === 'zh-CN';
  const label = zh ? '改动记录' : 'Change records';
  const selected = props.records.findIndex((record) => record.changeSetId === props.selectedId);
  return (
    <DropdownMenu
      label={label}
      align="end"
      trigger={
        <Button variant="ghost" size="compact" aria-label={label} data-testid="turn-change-record-picker">
          {`${selected + 1}/${props.records.length}`}
          <IconChevronDown width={12} height={12} />
        </Button>
      }
    >
      {props.records.map((record, index) => {
        const fileCount = record.fileCount || record.excludedPaths?.length || 0;
        const state = record.disposition === 'undone' ? (zh ? ' · 已撤销' : ' · Undone') : '';
        return (
          <DropdownMenuItem key={record.changeSetId} onSelect={() => props.onSelect(record.changeSetId)}>
            {zh ? `第 ${index + 1} 段 · ${fileCount} 个文件${state}` : `Segment ${index + 1} · ${fileCount} files${state}`}
          </DropdownMenuItem>
        );
      })}
    </DropdownMenu>
  );
}
