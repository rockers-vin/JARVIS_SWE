/**
 * Sandbox state enumeration
 */
export enum SandboxState {
  STARTING = "starting",
  STARTED = "started",
  STOPPED = "stopped",
  ARCHIVED = "archived",
  ERROR = "error",
}

/**
 * Execute response interface
 */
export interface ExecuteResponse {
  result: string;
  exitCode: number;
  stderr?: string;
}

/**
 * Git operations interface
 */
export interface IGitOperations {
  clone(repoUrl: string, targetDir: string, token?: string): Promise<void>;
  add(repoDir: string, files: string[]): Promise<void>;
  commit(repoDir: string, message: string, author?: { name: string; email: string }): Promise<void>;
  push(repoDir: string, remote: string, token?: string): Promise<void>;
  pull(repoDir: string, remote: string, token?: string): Promise<void>;
  createBranch(repoDir: string, branchName: string): Promise<void>;
  status(repoDir: string): Promise<{ files: string[] }>;
}

/**
 * Process operations interface
 */
export interface IProcessOperations {
  executeCommand(command: string, workingDir?: string): Promise<ExecuteResponse>;
  codeRun(code: string, language?: string): Promise<ExecuteResponse>;
}

/**
 * File operations interface
 */
export interface IFileOperations {
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  deleteFile(path: string): Promise<void>;
  listFiles(path: string): Promise<string[]>;
  exists(path: string): Promise<boolean>;
  createDirectory(path: string): Promise<void>;
}

/**
 * Sandbox creation parameters
 */
export interface SandboxCreateParams {
  language?: string;
  envVars?: Record<string, string>;
  autoStopInterval?: number;
  autoArchiveInterval?: number;
  autoDeleteInterval?: number;
  timeout?: number;
}

/**
 * Main sandbox interface that abstracts sandbox operations
 */
export interface ISandbox {
  readonly id: string;
  readonly state: SandboxState;
  readonly git: IGitOperations;
  readonly process: IProcessOperations;
  readonly files: IFileOperations;

  start(): Promise<void>;
  stop(): Promise<void>;
  delete(): Promise<void>;
}

/**
 * Sandbox client interface for managing sandbox lifecycle
 */
export interface ISandboxClient {
  create(params?: SandboxCreateParams, options?: { timeout?: number }): Promise<ISandbox>;
  get(sandboxId: string): Promise<ISandbox>;
  stop(sandbox: ISandbox): Promise<void>;
  delete(sandbox: ISandbox): Promise<void>;
}
