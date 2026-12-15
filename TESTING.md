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

用 `pnpm test mcp/server.test.ts` 启动真实 stdio 客户端和服务端进程。测试会在 127.0.0.1 的随机端口模拟管理 API，使用虚构凭据，不需要线上访问权限。线上验收仅调用列表、普通详情和标签统计。翻译会写入数据库，不用于只读验收。
