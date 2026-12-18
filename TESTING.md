# Testing Guide

## Overview
This project uses [Vitest](https://vitest.dev/) for unit and integration testing.

## Running Tests
To run all tests:
```bash
pnpm test
```

To run tests in watch mode:
```bash
pnpm test --watch
```

## Writing Tests
- Place test files next to the source files they test, named `*.test.ts` or `*.test.tsx`.
- Use `vi.mock` to mock external dependencies like Cloudflare bindings or `fetch`.

## Coverage
Ensure core logic, especially API routes and data transformations, are covered.

## MCP 集成测试

用 `pnpm test admin/api/mcp/route.test.ts` 验证 2026-07-28 服务发现、无握手调用、七个工具、Origin 和请求头校验。测试使用官方 v2 客户端并固定协议版本，D1 和 Gemini 均为模拟。旧握手和旧版工具调用必须在访问数据库前被拒绝。

线上验收确认匿名 POST 返回 403、旧版握手返回 400、新版能列出七个工具。仅调用列表、普通详情和标签统计。翻译会写入数据库，不用于只读验收。
