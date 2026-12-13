# Agent 卡：<名称>

```yaml
name:
version: 0.1.0
owner:
```

## 能力

- 能做什么（逐条列，避免「万能助手」式描述）

## 输入 / 输出

- 输入：schema 或示例
- 输出：schema 或示例

## 权限

```yaml
permissions:
  read: []
  write: []
  forbidden: [main, deploy/]
```

## 边界

- 明确不做的事
- 失败时的降级方式（转人工 / 返回错误 / 重试上限）

## 观测

- 日志字段：
- 成本计量：
- 超时与重试：
