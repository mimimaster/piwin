# Fusion：按会话选择执行模型

对照 [Antigravity Orchestrator](https://antigravity.google/docs/models/#orchestrator) 和 [AGY Lab 的单会话选择](https://github.com/Fanch-hui/agy-lab/blob/main/docs/desktop.md#orchestrator-编排与单会话选择)：把规划与执行分给不同模型，选择可以留在当前会话。AGY Lab 让模型进入 Antigravity 的原生 Orchestrator；它不另写一个调度器。

## 怎么用

1. 在 Piwin 的 Agent 对话里，从输入框的模型选择器选主模型（负责规划和审查），思考档位仍从主模型选择器设置。
2. 选 **编排方案 → Fusion**，再次打开编排菜单，从 **执行模型（当前会话）** 指定一个已启用的聊天模型。选择 **继承 Fusion 设置** 即恢复全局 Fusion 角色配置；如果全局未指定，则沿用主模型。
3. 下一轮开始使用新选择。已有轮次不会中途改模型；切换会话或重开后，各自仍保留自己的选择。执行模型后来被移除或禁用时，不会偷偷换模型，可以回菜单重选或恢复继承。

Piwin 使用现有 Fusion 边界：主模型将明确任务交给单一工作树执行者；执行者只接收任务简报，不共享主会话完整历史；产物仍需原有审查及显式应用。若旧执行者还有保留的待处理产物，变更执行模型后先处理该产物再继续，不把旧子会话转给新模型。此功能不重现 AGY 的同历史自动接力或自动回切，也不新增账号接入方式、全局默认或降低工具权限。
