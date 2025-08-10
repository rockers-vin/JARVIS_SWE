import { Daytona, Sandbox } from "@daytonaio/sdk";
import { createLogger, LogLevel } from "./logger.js";
import { GraphConfig, TargetRepository } from "@open-swe/shared/open-swe/types";
import { DEFAULT_SANDBOX_CREATE_PARAMS } from "../constants.js";
import { getGitHubTokensFromConfig } from "./github-tokens.js";
import { cloneRepo } from "./github/git.js";
import { FAILED_TO_GENERATE_TREE_MESSAGE, getCodebaseTree } from "./tree.js";
import { isLocalMode } from "@open-swe/shared/open-swe/local-mode";
import { createSandboxClient, ISandboxClient, SandboxFactory } from "./local-sandbox/index.js";

const logger = createLogger(LogLevel.INFO, "Sandbox");

// Singleton instance of Daytona
let daytonaInstance: Daytona | null = null;
// Singleton instance of sandbox client
let sandboxClientInstance: ISandboxClient | null = null;

/**
 * Returns a shared Daytona instance (for backward compatibility)
*/ 
export function daytonaClient(): Daytona {
  if (!daytonaInstance) {
    daytonaInstance = new Daytona();
  }
  return daytonaInstance;
}


/**
 * Returns a shared sandbox client instance (new abstracted interface)
 */
export function sandboxClient(): ISandboxClient {
  if (!sandboxClientInstance) {
    sandboxClientInstance = createSandboxClient();
  }
  return sandboxClientInstance;
}

/**
 * Get current sandbox provider type
 */
export function getSandboxProvider(): string {
  return SandboxFactory.getInstance().getProvider();
}

/**
 * Stops the sandbox. Either pass an existing sandbox client, or a sandbox session ID.
 * If no sandbox client is provided, the sandbox will be connected to.
 
 * @param sandboxSessionId The ID of the sandbox to stop.
 * @param sandbox The sandbox client to stop. If not provided, the sandbox will be connected to.
 * @returns The sandbox session ID.
 */
export async function stopSandbox(sandboxSessionId: string): Promise<string> {
  // Use the configured sandbox provider
  const sandbox = await sandboxClient().get(sandboxSessionId);
  await sandboxClient().stop(sandbox);
  return sandbox.id;
}

/**
 * Deletes the sandbox.
 * @param sandboxSessionId The ID of the sandbox to delete.
 * @returns True if the sandbox was deleted, false if it failed to delete.
 */
export async function deleteSandbox(
  sandboxSessionId: string,
): Promise<boolean> {
  try {
    // Use the configured sandbox provider
    const sandbox = await sandboxClient().get(sandboxSessionId);
    await sandboxClient().delete(sandbox);
    return true;
  } catch (error) {
    logger.error("Failed to delete sandbox", {
      sandboxSessionId,
      error,
    });
    return false;
  }
}

async function createSandbox(attempt: number): Promise<Sandbox | null> {
  try {
    // Use the configured sandbox provider
    const sandbox = await sandboxClient().create(DEFAULT_SANDBOX_CREATE_PARAMS, {
      timeout: 100, // 100s timeout on creation.
    });
    // Cast to Sandbox type for compatibility
    return sandbox as any as Sandbox;
  } catch (e) {
    logger.error("Failed to create sandbox", {
      attempt,
      ...(e instanceof Error
        ? {
            name: e.name,
            message: e.message,
            stack: e.stack,
          }
        : {
            error: e,
          }),
    });
    return null;
  }
}

export async function getSandboxWithErrorHandling(
  sandboxSessionId: string | undefined,
  targetRepository: TargetRepository,
  branchName: string,
  config: GraphConfig,
): Promise<{
  sandbox: Sandbox;
  codebaseTree: string | null;
  dependenciesInstalled: boolean | null;
}> {
  if (isLocalMode(config)) {
    const mockSandbox = {
      id: sandboxSessionId || "local-mock-sandbox",
      state: "started",
    } as Sandbox;

    return {
      sandbox: mockSandbox,
      codebaseTree: null,
      dependenciesInstalled: null,
    };
  }
  if (sandboxSessionId) {
    // Case 1: Sandbox ID provided - only look for existing Docker sandbox, never create new
    try {
      logger.info("Getting existing sandbox by ID", { sandboxSessionId });
      // Try to get existing sandbox using Docker provider only
      const sandbox = await sandboxClient().get(sandboxSessionId) as any as Sandbox;

      // Check sandbox state
      const state = sandbox.state;

      if (state === "started") {
        return {
          sandbox,
          codebaseTree: null,
          dependenciesInstalled: null,
        };
      }

      if (state === "stopped" || state === "archived") {
        await sandbox.start();
        return {
          sandbox,
          codebaseTree: null,
          dependenciesInstalled: null,
        };
      }

      // For any other state, throw error - don't create new sandbox
      throw new Error(`Sandbox in unrecoverable state: ${state}`);
    } catch (error) {
      // When a sandbox ID is provided, we should NEVER create a new sandbox
      // as this would cause all file additions and changes to be lost
      logger.error("Failed to find existing sandbox - will not create new one to prevent data loss", {
        sandboxSessionId,
        error,
      });
      
      // Throw a clear error indicating the sandbox could not be found
      throw new Error(`Cannot find existing sandbox with ID ${sandboxSessionId}. Creating a new sandbox would cause data loss. Please ensure the sandbox exists and is accessible.`);
    }
  } else {
    // Case 2: No sandbox ID provided - create new Docker sandbox with full setup
    logger.info("Creating new sandbox with repository setup");
    
    let sandbox: Sandbox | null = null;
    let numSandboxCreateAttempts = 0;
    while (!sandbox && numSandboxCreateAttempts < 3) {
      sandbox = await createSandbox(numSandboxCreateAttempts);
      if (!sandbox) {
        numSandboxCreateAttempts++;
      }
    }

    if (!sandbox) {
      throw new Error("Failed to create sandbox after 3 attempts");
    }

    const { githubInstallationToken } = getGitHubTokensFromConfig(config);

    // Clone repository
    await cloneRepo(sandbox, targetRepository, {
      githubInstallationToken,
      stateBranchName: branchName,
    });

    // Get codebase tree
    const codebaseTree = await getCodebaseTree(
      config,
      sandbox.id,
      targetRepository,
    );
    const codebaseTreeToReturn =
      codebaseTree === FAILED_TO_GENERATE_TREE_MESSAGE ? null : codebaseTree;

    logger.info("Sandbox created successfully", {
      sandboxId: sandbox.id,
    });
    return {
      sandbox,
      codebaseTree: codebaseTreeToReturn,
      dependenciesInstalled: false,
    };
  }
}
