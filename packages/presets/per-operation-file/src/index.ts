import { join } from 'path';
import { buildASTSchema, DocumentNode, FragmentDefinitionNode, GraphQLSchema, Kind, OperationDefinitionNode } from 'graphql';
import addPlugin from '@graphql-codegen/add';
import { CodegenPlugin, Types } from '@graphql-codegen/plugin-helpers';
import {
  getConfigValue,
} from '@graphql-codegen/visitor-plugin-common';
import type { Source } from '@graphql-tools/utils';
import { resolveDocumentImports } from './resolve-document-imports.js';
import { generateOperationFilePath } from './utils.js';

export type PerOperationFileConfig = {
  /**
   * @description Required, should point to the base schema types file.
   * The key of the output is used a the base path for this file.
   *
   * If you wish to use an NPM package or a local workspace package, make sure to prefix the package name with `~`.
   *
   * @exampleMarkdown
   * ```ts filename="codegen.ts"
   *  import type { CodegenConfig } from '@graphql-codegen/cli';
   *
   *  const config: CodegenConfig = {
   *    // ...
   *    generates: {
   *      'path/to/file.ts': {
   *        preset: 'per-operation-file',
   *        plugins: ['typescript-operations'],
   *        presetConfig: {
   *          baseTypesPath: 'types.ts'
   *        },
   *      },
   *    },
   *  };
   *  export default config;
   * ```
   */
  baseTypesPath: string;

  /**
   * @description Optional, sets the extension for the generated files.
   * @default .ts
   *
   * @exampleMarkdown
   * ```ts filename="codegen.ts"
   *  import type { CodegenConfig } from '@graphql-codegen/cli';
   *
   *  const config: CodegenConfig = {
   *    // ...
   *    generates: {
   *      'path/to/file.ts': {
   *        preset: 'per-operation-file',
   *        plugins: ['typescript-operations'],
   *        presetConfig: {
   *          baseTypesPath: 'types.ts',
   *          extension: '.generated.ts',
   *        },
   *      },
   *    },
   *  };
   *  export default config;
   * ```
   */
  extension?: string;

  /**
   * @description Optional, override the `cwd` of the execution.
   * @default process.cwd()
   *
   * @exampleMarkdown
   * ```ts filename="codegen.ts"
   *  import type { CodegenConfig } from '@graphql-codegen/cli';
   *
   *  const config: CodegenConfig = {
   *    // ...
   *    generates: {
   *      'path/to/file.ts': {
   *        preset: 'per-operation-file',
   *        plugins: ['typescript-operations'],
   *        presetConfig: {
   *          baseTypesPath: 'types.ts',
   *          cwd: '/some/path'
   *        },
   *      },
   *    },
   *  };
   *  export default config;
   * ```
   */
  cwd?: string;

  /**
   * @description Optional, defines a folder where the generated files will be created.
   * @default '__generated__'
   *
   * @exampleMarkdown
   * ```ts filename="codegen.ts"
   *  import type { CodegenConfig } from '@graphql-codegen/cli';
   *
   *  const config: CodegenConfig = {
   *    // ...
   *    generates: {
   *      'path/to/file.ts': {
   *        preset: 'per-operation-file',
   *        plugins: ['typescript-operations'],
   *        presetConfig: {
   *          baseTypesPath: 'types.ts',
   *          folder: '__generated__'
   *        },
   *      },
   *    },
   *  };
   *  export default config;
   * ```
   */
  folder?: string;

  /**
   * @description Optional, override the name of the import namespace used to import from the `baseTypesPath` file.
   * @default Types
   *
   * @exampleMarkdown
   * ```ts filename="codegen.ts"
   *  import type { CodegenConfig } from '@graphql-codegen/cli';
   *
   *  const config: CodegenConfig = {
   *    // ...
   *    generates: {
   *      'path/to/file.ts': {
   *        preset: 'per-operation-file',
   *        plugins: ['typescript-operations'],
   *        presetConfig: {
   *          baseTypesPath: 'types.ts',
   *          importTypesNamespace: 'SchemaTypes'
   *        },
   *      },
   *    },
   *  };
   *  export default config;
   * ```
   */
  importTypesNamespace?: string;
};

/**
 * Extract operation and fragment names from a document
 */
function extractDefinitions(document: DocumentNode): Array<{ name: string; definition: OperationDefinitionNode | FragmentDefinitionNode }> {
  const definitions: Array<{ name: string; definition: OperationDefinitionNode | FragmentDefinitionNode }> = [];

  for (const def of document.definitions) {
    if (def.kind === Kind.OPERATION_DEFINITION && def.name) {
      definitions.push({ name: def.name.value, definition: def });
    } else if (def.kind === Kind.FRAGMENT_DEFINITION) {
      definitions.push({ name: def.name.value, definition: def });
    }
  }

  return definitions;
}

export const preset: Types.OutputPreset<PerOperationFileConfig> = {
  buildGeneratesSection: options => {
    const schemaObject: GraphQLSchema = options.schemaAst
      ? options.schemaAst
      : buildASTSchema(options.schema, options.config as any);

    const baseDir = options.presetConfig.cwd || process.cwd();
    const extension = options.presetConfig.extension || '.ts';
    const folder = options.presetConfig.folder || '__generated__';
    const importTypesNamespace = options.presetConfig.importTypesNamespace || 'Types';

    const { baseTypesPath } = options.presetConfig;

    if (!baseTypesPath) {
      throw new Error(
        `Preset "per-operation-file" requires you to specify "baseTypesPath" configuration!`,
      );
    }

    const shouldAbsolute = !baseTypesPath.startsWith('~');

    const pluginMap: { [name: string]: CodegenPlugin } = {
      ...options.pluginMap,
      add: addPlugin,
    };

    // Resolve fragment dependencies using our adapted fragment resolver
    // Fragment paths will be generated based on fragment names
    const sources = resolveDocumentImports(
      options,
      schemaObject,
      {
        baseDir,
        folder,
        extension,
        schemaTypesSource: {
          path: shouldAbsolute ? join(options.baseOutputDir, baseTypesPath) : baseTypesPath,
          namespace: importTypesNamespace,
        },
        typesImport: options.config.useTypeImports ?? false,
      },
      getConfigValue(options.config.dedupeFragments, false),
    );

    const artifacts: Array<Types.GenerateOptions> = [];

    // Now split each source into separate files per operation/fragment
    for (const source of sources) {
      const definitions = extractDefinitions(source.documents[0].document);

      for (const { name, definition } of definitions) {
        const filename = generateOperationFilePath(
          source.documents[0].location,
          name,
          folder,
          extension,
        );

        // Create a document with just this operation/fragment
        const singleDefDocument: DocumentNode = {
          kind: Kind.DOCUMENT,
          definitions: [definition],
        };

        const singleDefSource: Source = {
          rawSDL: source.documents[0].rawSDL, // TODO: might need to filter this
          document: singleDefDocument,
          location: source.documents[0].location,
        };

        // Update fragment imports to use the correct output path for this operation
        const updatedFragmentImports = source.fragmentImports.map(fragmentImport => ({
          ...fragmentImport,
          outputPath: filename, // Update to actual output path
        }));

        const plugins = [
          ...(options.config.globalNamespace
            ? []
            : source.importStatements.map(importStatement => ({
                add: { content: importStatement },
              }))),
          ...options.plugins,
        ];

        const config = {
          ...options.config,
          exportFragmentSpreadSubTypes: true,
          namespacedImportName: importTypesNamespace,
          externalFragments: source.externalFragments,
          fragmentImports: updatedFragmentImports,
        };

        artifacts.push({
          ...options,
          filename,
          documents: [singleDefSource],
          plugins,
          pluginMap,
          config,
          schema: options.schema,
          schemaAst: schemaObject,
          skipDocumentsValidation:
            typeof options.config.skipDocumentsValidation === 'undefined'
              ? { skipDuplicateValidation: true }
              : options.config.skipDocumentsValidation,
        });
      }
    }

    return artifacts;
  },
};

export default preset;

