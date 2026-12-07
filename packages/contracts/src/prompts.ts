/**
 * 提示词模板注册表类型定义（对应 `~/.piwin/prompts` 及多来源 Pi 提示词模板）。
 *
 * 定义模板来源分类、列表摘要及用户级额外路径/禁用列表配置，供 Host 扫描发现与设置页管理使用。
 */
/** Prompt template registry (Pi prompt templates under ~/.piwin/prompts). */

/** 提示词模板来源：`bundled` 应用内置、`user` 用户目录、`project` 项目目录、`mapped` 映射目录、`pi-native` Pi 原生目录。 */
export type PromptTemplateSource = 'bundled' | 'user' | 'project' | 'mapped' | 'pi-native';

/** 单个提示词模板的元信息摘要，用于列表与快捷指令补全。 */
export type PromptTemplateSummary = {
  id: string;
  name: string;
  description: string;
  source: PromptTemplateSource;
  path: string;
  enabled: boolean;
};

/** 提示词模板的发现路径与禁用列表配置（保存在全局设置中，`disabledIds` 为去掉 `.md` 后缀的文件名）。 */
export type PromptsConfig = {
  /** Extra prompt template files or directories. */
  extraPaths: string[];
  /** Disabled template ids (filename without .md). */
  disabledIds: string[];
};
