import { join } from 'path';
import { buildASTSchema, DocumentNode, FragmentDefinitionNode, GraphQLSchema, isEnumType, isInputObjectType, isScalarType, Kind, OperationDefinitionNode, TypeInfo, visit, visitWithTypeInfo } from 'graphql';
import addPlugin from '@graphql-codegen/add';
import { CodegenPlugin, Types } from '@graphql-codegen/plugin-helpers';
import {
  FragmentImport,
  generateImportStatement,
  getConfigValue,
  ImportDeclaration,
  LoadedFragment,
  resolveImportSource,
} from '@graphql-codegen/visitor-plugin-common';
import type { Source } from '@graphql-tools/utils';
import { resolveDocumentImports } from './resolve-document-imports.js';
import { generateOperationFilePath } from './utils.js';
import { generatePersistedDocuments, PersistedDocumentsConfig } from './persisted-documents.js';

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

  /**
   * @description Optional, enables generation of a persisted-documents.json file
   * that maps operation hashes to their full query bodies (with __typename added).
   * Compatible with Apollo Client's persisted queries.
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
   *          persistedDocuments: {
   *            output: 'build/persisted-documents.json'
   *          }
   *        },
   *      },
   *    },
   *  };
   *  export default config;
   * ```
   */
  persistedDocuments?: PersistedDocumentsConfig;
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

/**
 * Collects all fragment names directly referenced by a definition via FragmentSpread nodes.
 * This only gets DIRECT references - not transitive dependencies.
 */
function getDirectlyReferencedFragments(definition: OperationDefinitionNode | FragmentDefinitionNode): Set<string> {
  const referencedFragments = new Set<string>();

  visit(definition, {
    FragmentSpread: (node) => {
      referencedFragments.add(node.name.value);
    },
  });

  return referencedFragments;
}

/**
 * Creates LoadedFragment objects for local fragments so they can be treated as external fragments
 * during code generation. This ensures proper validation and type generation.
 */
function createLoadedFragments(fragments: FragmentDefinitionNode[]): LoadedFragment<{ level: number }>[] {
  return fragments.map(frag => ({
    level: 0,
    isExternal: true,
    name: frag.name.value,
    onType: frag.typeCondition.name.value,
    node: frag,
  }));
}

/**
 * Analyzes fragment dependencies for a definition.
 *
 * Returns two sets:
 * 1. `allNeeded` - ALL fragments needed (including transitive) - for externalFragments
 * 2. `directlyNeeded` - Only DIRECT dependencies - for fragmentImports
 *
 * Why the distinction?
 * - `externalFragments` must include all transitive deps so the plugin can resolve types
 * - `fragmentImports` should only include direct deps; transitive deps are imported by intermediate files
 *
 * Example: Query → FragA → FragB
 * - Query's externalFragments: [FragA, FragB] (plugin needs both)
 * - Query's fragmentImports: [FragA] (only direct; FragA.ts imports FragB)
 *
 * @param definition - The operation/fragment definition to analyze
 * @param externalFragments - All external fragments available (from other files)
 * @param localFragmentMap - Map of local fragment names to their definitions
 */
function analyzeFragmentDependencies(
  definition: OperationDefinitionNode | FragmentDefinitionNode,
  externalFragments: LoadedFragment<{ level: number }>[],
  localFragmentMap: Map<string, FragmentDefinitionNode>,
): { allNeeded: Set<string>; directlyNeeded: Set<string> } {
  const allNeeded = new Set<string>();

  // Build a map for quick lookup of external fragment nodes
  const externalFragmentMap = new Map<string, FragmentDefinitionNode>();
  for (const frag of externalFragments) {
    externalFragmentMap.set(frag.name, frag.node);
  }

  function collectTransitive(fragmentNames: Set<string>) {
    for (const name of fragmentNames) {
      if (allNeeded.has(name)) continue;

      // Check if this fragment exists (either local or external)
      const localDef = localFragmentMap.get(name);
      const externalDef = externalFragmentMap.get(name);
      const fragmentDef = localDef || externalDef;

      if (fragmentDef) {
        allNeeded.add(name);
        // Get transitive dependencies
        const transitiveDeps = getDirectlyReferencedFragments(fragmentDef);
        collectTransitive(transitiveDeps);
      }
    }
  }

  // Get direct references from the definition
  const directlyNeeded = getDirectlyReferencedFragments(definition);

  // Collect all transitive dependencies (includes direct ones)
  collectTransitive(directlyNeeded);

  return { allNeeded, directlyNeeded };
}

/**
 * Creates fragment import declarations for local fragments.
 * After splitting, these fragments will be in separate files, so we need to generate imports.
 *
 * Example: query references RetailerServicesData → import from './RetailerServicesData.ts'
 *
 * NOTE: We use the fragment registry to get the proper import identifiers (with correct naming/suffix)
 * instead of hardcoding them, since naming depends on config (dedupeOperationSuffix, etc.)
 */
function createLocalFragmentImports(
  localFragments: FragmentDefinitionNode[],
  fragmentRegistry: any,
  sourceLocation: string,
  currentFilename: string,
  folder: string,
  extension: string,
  options: {
    baseDir: string;
    baseOutputDir: string;
    emitLegacyCommonJSImports?: boolean;
    importExtension?: string;
    useTypeImports?: boolean;
  }
): ImportDeclaration<FragmentImport>[] {
  return localFragments.map((frag): ImportDeclaration<FragmentImport> => {
    const fragmentFilePath = generateOperationFilePath(
      sourceLocation,
      frag.name.value,
      folder,
      extension,
    );

    // Get the proper import identifiers from the fragment registry
    // (calculated by fragment-resolver using BaseVisitor with correct naming conventions)
    const registryEntry = fragmentRegistry[frag.name.value];
    const identifiers: FragmentImport[] = registryEntry?.imports || [
      // Fallback if not in registry (shouldn't happen, but be safe)
      {
        name: `${frag.name.value}FragmentDoc`,
        kind: 'document',
      },
      {
        name: `${frag.name.value}Fragment`,
        kind: 'type',
      },
    ];

    return {
      baseDir: options.baseDir,
      baseOutputDir: options.baseOutputDir,
      outputPath: currentFilename,
      importSource: {
        path: fragmentFilePath,
        identifiers,
      },
      emitLegacyCommonJSImports: options.emitLegacyCommonJSImports,
      importExtension: options.importExtension as '' | `.${string}` | undefined,
      typesImport: options.useTypeImports ?? false,
    };
  });
}

/**
 * TYPES IMPORT OPTIMIZATION
 *
 * Determines if `import * as Types from '...'` is actually needed for this specific operation/fragment.
 *
 * Background:
 * The standard `isUsingTypes()` function is too broad - it returns true for ANY schema type reference,
 * including object types. But object types don't need imports since they're generated inline.
 *
 * We ONLY need the Types import when generated code actually references the Types namespace:
 *
 * ✅ NEEDS IMPORT:
 * - Operations (query/mutation/subscription) - ALWAYS generate `Types.Exact<{...}>` for Variables type
 *   (even operations without variables: `Types.Exact<{ [key: string]: never; }>`)
 * - Enums - generate `role: Types.Role`
 * - Custom scalars (unless mapped to primitives) - generate `date: Types.DateTime`
 * - Input types - used in variables as `Types.MyInput`
 *
 * ❌ NO IMPORT NEEDED:
 * - Fragments with only scalars/object types - no Types namespace references
 * - Custom scalars mapped to primitives (JSON → any) - uses TypeScript primitives
 * - Object type references (User, Product) - generated inline, not from Types
 *
 * This optimization reduces unnecessary imports and makes generated files cleaner.
 */
function needsSchemaTypesImport(document: DocumentNode, schema: GraphQLSchema, config: any): boolean {
  const builtInScalars = ['String', 'Int', 'Float', 'Boolean', 'ID'];
  const primitiveTypes = ['any', 'string', 'number', 'boolean', 'null', 'undefined', 'void', 'never', 'unknown'];
  let needsImport = false;

  const scalarMappings = config.scalars || {};

  /**
   * STEP 1: Check for operations (queries/mutations/subscriptions)
   * ALL operations generate a Variables type that uses Types.Exact, even without variables:
   * `export type MyQueryVariables = Types.Exact<{ [key: string]: never; }>;`
   *
   * This is true for typescript-operations plugin regardless of whether the operation
   * has any variable definitions or not.
   */
  let hasOperation = false;
  const referencedTypeNames = new Set<string>();

  visit(document, {
    OperationDefinition: () => {
      hasOperation = true;
    },
    VariableDefinition: (node) => {
      const typeName = getBaseTypeName(node.type);
      referencedTypeNames.add(typeName);
    },
    FragmentDefinition: (node) => {
      referencedTypeNames.add(node.typeCondition.name.value);
    },
  });

  // All operations need Types import for Variables type
  if (hasOperation) {
    return true;
  }

  /**
   * STEP 2: Check if any schema types actually need importing
   *
   * Helper that checks if a GraphQL type requires an import from Types namespace.
   * Returns true only for enums, custom scalars (unless mapped to primitives), and input types.
   */
  const checkType = (type: any): boolean => {
    if (!type) return false;

    // Unwrap wrapper types (List, NonNull)
    while ('ofType' in type && type.ofType) {
      type = type.ofType;
    }

    // Enums always need import: `role: Types.Role`
    if (isEnumType(type)) {
      return true;
    }

    // Custom scalars - depends on mapping
    if (isScalarType(type) && !builtInScalars.includes(type.name)) {
      const mapping = scalarMappings[type.name];

      // No mapping = defaults to 'any' = no import needed
      if (!mapping) {
        return false;
      }

      // Mapped to primitive (string, any, number, etc.) = no import needed
      if (typeof mapping === 'string' && primitiveTypes.includes(mapping)) {
        return false;
      }

      // Mapped to object with input/output
      if (typeof mapping === 'object') {
        const inputMapping = mapping.input || mapping.output;
        const outputMapping = mapping.output || mapping.input;
        if (primitiveTypes.includes(inputMapping) && primitiveTypes.includes(outputMapping)) {
          return false;
        }
      }

      // Scalar mapped to custom type (e.g., Date) = needs import
      return true;
    }

    // Input types always need import: `input: Types.MyInput`
    if (isInputObjectType(type)) {
      return true;
    }

    return false;
  };

  /**
   * STEP 3: Check variable types
   * Variables can use enums, input types, or custom scalars directly
   */
  for (const typeName of referencedTypeNames) {
    const type = schema.getType(typeName);
    if (checkType(type)) {
      return true;
    }
  }

  /**
   * STEP 4: Check field return types
   * Use TypeInfo to properly resolve field types through the schema.
   * This catches cases like: user { role } where 'role' returns an enum.
   *
   * IMPORTANT: Only check the FIRST definition (the actual operation/fragment being generated).
   * Don't check external fragments - those will have their own imports.
   */
  // Create a document with ONLY the first definition for type checking
  const singleDefOnly: DocumentNode = {
    kind: Kind.DOCUMENT,
    definitions: [document.definitions[0]],
  };

  const typeInfo = new TypeInfo(schema);

  visit(singleDefOnly, visitWithTypeInfo(typeInfo, {
    Field: () => {
      const fieldType = typeInfo.getType();
      if (checkType(fieldType)) {
        needsImport = true;
      }
    },
  }));

  return needsImport;
}

/**
 * Extract the base type name from a type node
 */
function getBaseTypeName(type: any): string {
  if (type.kind === 'NamedType') {
    return type.name.value;
  }
  if (type.kind === 'ListType' || type.kind === 'NonNullType') {
    return getBaseTypeName(type.type);
  }
  return '';
}

/**
 * PER-OPERATION-FILE PRESET
 *
 * Generates ONE FILE PER OPERATION/FRAGMENT instead of one file per source file.
 *
 * Architecture:
 * 1. Fragment Resolution: Analyze all documents to build fragment registry and dependencies
 * 2. Document Splitting: Split each source document into separate operations/fragments
 * 3. Local Fragment Handling: Treat same-file fragments as external after splitting
 * 4. Import Optimization: Only add Types import when actually needed (enums, scalars, operations)
 *
 * Example:
 * Input:  src/user.ts with query GetUser + fragment UserFields
 * Output: src/__generated__/GetUser.ts + src/__generated__/UserFields.ts
 */
export const preset: Types.OutputPreset<PerOperationFileConfig> = {
  buildGeneratesSection: options => {
    const schemaObject: GraphQLSchema = options.schemaAst
      ? options.schemaAst
      : buildASTSchema(options.schema, options.config as any);

    // Extract configuration with defaults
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

    /**
     * PHASE 1: FRAGMENT RESOLUTION
     *
     * Analyze all documents to build fragment registry and resolve dependencies.
     * This uses our adapted fragment-resolver that generates paths based on fragment NAMES
     * (not source file names), enabling proper imports after splitting.
     */
    const { results: sources, fragmentRegistry } = resolveDocumentImports(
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

    /**
     * MAIN SPLITTING LOGIC
     *
     * For each source document (input file), we:
     * 1. Extract all operations and fragments
     * 2. Create a separate output file for EACH operation/fragment
     * 3. Handle fragment dependencies (both external and local)
     */
    for (const source of sources) {
      const definitions = extractDefinitions(source.documents[0].document);

      // Process each operation/fragment definition separately
      for (const { name, definition } of definitions) {
        // Generate output file path: sourceDir/folder/OperationName.extension
        const filename = generateOperationFilePath(
          source.documents[0].location,
          name,
          folder,
          extension,
        );

        // Create a document with ONLY this single definition
        const singleDefDocument: DocumentNode = {
          kind: Kind.DOCUMENT,
          definitions: [definition],
        };

        // Note: Initially create source with just the single definition
        // We'll update it later to include external fragments
        const singleDefSource: Source = {
          rawSDL: source.documents[0].rawSDL, // Contains all original SDL (not filtered)
          document: singleDefDocument,         // Initially just this one definition
          location: source.documents[0].location,
        };

        /**
         * HANDLE LOCAL FRAGMENTS
         *
         * Problem: If source file has both query + fragment in same gql template:
         *   gql`query MyQuery { ...MyFrag } fragment MyFrag { ... }`
         *
         * After splitting, MyQuery needs to import from MyFrag.ts, but fragment
         * resolver marked MyFrag as "local" (same document).
         *
         * Solution: Treat local fragments as external after splitting.
         * Only include fragments that are actually referenced by this definition.
         */

        // Build a map of local fragment names -> definitions for lookup
        const localFragmentMap = new Map<string, FragmentDefinitionNode>();
        for (const d of definitions) {
          if (d.definition.kind === Kind.FRAGMENT_DEFINITION && d.name !== name) {
            localFragmentMap.set(d.name, d.definition as FragmentDefinitionNode);
          }
        }

        /**
         * ANALYZE FRAGMENT DEPENDENCIES
         *
         * We need two different sets of fragments:
         * 1. allNeeded - ALL transitive deps for externalFragments (plugin needs these for type resolution)
         * 2. directlyNeeded - Only DIRECT deps for fragmentImports (transitive deps handled by intermediate files)
         *
         * Example: Query → FragA → FragB
         * - externalFragments: [FragA, FragB] (plugin needs both for types)
         * - fragmentImports: [FragA] (only direct; FragA.ts already imports FragB)
         */
        const { allNeeded, directlyNeeded } = analyzeFragmentDependencies(
          definition,
          source.externalFragments,
          localFragmentMap,
        );

        // Filter local fragments to only those in the transitive dependency set
        // (for externalFragments - plugin needs all of them)
        const allLocalFragments = Array.from(localFragmentMap.entries())
          .filter(([fragName]) => allNeeded.has(fragName))
          .map(([, fragDef]) => fragDef);
        const localFragmentNodes = createLoadedFragments(allLocalFragments);

        // Filter external fragments to only those actually needed by this definition
        const filteredExternalFragments = source.externalFragments.filter(
          frag => allNeeded.has(frag.name)
        );

        // Combine filtered external fragments + local fragments (all transitive deps)
        const allExternalFragments = [
          ...filteredExternalFragments,
          ...localFragmentNodes,
        ];

        /**
         * UPDATE FRAGMENT IMPORTS
         *
         * Only import DIRECT dependencies, not transitive ones.
         * Transitive dependencies are imported by the intermediate fragment files.
         *
         * 1. External fragments: Filter to only DIRECTLY needed ones, update outputPath
         * 2. Local fragments: Generate imports only for DIRECTLY referenced fragments
         */
        const updatedFragmentImports = source.fragmentImports
          // Filter to only include imports for fragments DIRECTLY referenced
          .filter(fragmentImport => {
            // Check if any of the import's identifiers are for directly needed fragments
            return fragmentImport.importSource.identifiers.some(id => {
              // Check if this identifier's name matches a directly needed fragment
              for (const neededName of directlyNeeded) {
                if (id.name === neededName || id.name.startsWith(neededName)) {
                  return true;
                }
              }
              return false;
            });
          })
          .map(fragmentImport => ({
            ...fragmentImport,
            outputPath: filename,
          }));

        // Only create imports for DIRECTLY referenced local fragments
        const directlyNeededLocalFragments = Array.from(localFragmentMap.entries())
          .filter(([fragName]) => directlyNeeded.has(fragName))
          .map(([, fragDef]) => fragDef);

        const localFragmentImports = createLocalFragmentImports(
          directlyNeededLocalFragments,
          fragmentRegistry,
          source.documents[0].location,
          filename,
          folder,
          extension,
          {
            baseDir,
            baseOutputDir: options.baseOutputDir,
            emitLegacyCommonJSImports: options.config.emitLegacyCommonJSImports,
            importExtension: options.config.importExtension,
            useTypeImports: options.config.useTypeImports,
          }
        );

        const allFragmentImports = [
          ...updatedFragmentImports,
          ...localFragmentImports,
        ];

        /**
         * CHECK IF TYPES IMPORT IS NEEDED
         *
         * We only add `import * as Types from '...'` if the operation actually uses:
         * - Enums (e.g., Role.ADMIN)
         * - Custom scalars mapped to non-primitives
         * - Input types (in variables)
         * - Operations (all operations generate Variables type using Types.Exact)
         *
         * We DON'T import for just object type references (e.g., fragment on User)
         *
         * Note: We check against a document WITH external fragments for type detection,
         * but we DON'T pass this to the plugin (that would create duplicate definitions).
         */
        const singleDefDocumentWithFragments: DocumentNode = {
          ...singleDefDocument,
          definitions: [
            ...singleDefDocument.definitions,
            ...allExternalFragments.map(fragment => fragment.node),
          ],
        };

        const needsTypesImport = needsSchemaTypesImport(singleDefDocumentWithFragments, schemaObject, options.config);

        // Generate the schema types import statement if needed
        const importStatements: string[] = [];
        if (needsTypesImport && !options.config.globalNamespace) {
          const schemaTypesImportStatement = generateImportStatement({
            baseDir,
            emitLegacyCommonJSImports: options.config.emitLegacyCommonJSImports,
            importExtension: options.config.importExtension,
            importSource: resolveImportSource({
              path: shouldAbsolute ? join(options.baseOutputDir, baseTypesPath) : baseTypesPath,
              namespace: importTypesNamespace,
            }),
            baseOutputDir: options.baseOutputDir,
            outputPath: filename,
            typesImport: options.config.useTypeImports ?? false,
          });
          importStatements.push(schemaTypesImportStatement);
        }

        /**
         * BUILD PLUGIN CONFIGURATION
         *
         * Plugins are processed in order:
         * 1. 'add' plugin - adds import statements
         * 2. User plugins - generate actual operation code (typescript-operations, etc.)
         */
        const plugins = [
          ...importStatements.map(importStatement => ({
            add: { content: importStatement },
          })),
          ...options.plugins,
        ];

        const config = {
          ...options.config,
          exportFragmentSpreadSubTypes: true,
          namespacedImportName: importTypesNamespace,
          externalFragments: allExternalFragments,  // Includes both external + local fragments
          fragmentImports: allFragmentImports,       // Import declarations for all fragments
        };

        /**
         * CREATE GENERATION ARTIFACT
         *
         * Each artifact represents one output file with its configuration.
         * The codegen core will process each artifact through the plugin pipeline.
         */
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
              ? { skipDuplicateValidation: true }  // Skip duplicate validation by default
              : options.config.skipDocumentsValidation,
        });
      }
    }

    /**
     * PERSISTED DOCUMENTS GENERATION
     *
     * If persistedDocuments is configured, generate a JSON file mapping
     * operation hashes to their full query bodies (with __typename added).
     * This happens in a single pass - no second document scan required.
     */
    const { persistedDocuments: persistedDocumentsConfig } = options.presetConfig;

    if (persistedDocumentsConfig?.output) {
      // Collect all source documents for persisted document generation
      const allDocuments = options.documents;

      // Generate the persisted documents map
      const persistedDocsMap = generatePersistedDocuments(allDocuments);

      // Add artifact for the persisted documents JSON file
      artifacts.push({
        ...options,
        filename: join(options.baseOutputDir, persistedDocumentsConfig.output),
        plugins: [
          {
            [`persisted-documents`]: {},
          },
        ],
        pluginMap: {
          [`persisted-documents`]: {
            plugin: () => ({
              content: JSON.stringify(persistedDocsMap, null, 2),
            }),
          },
        },
        schema: options.schema,
        schemaAst: schemaObject,
        config: {},
        documents: allDocuments,
        skipDocumentsValidation: true,
      });
    }

    return artifacts;
  },
};

export default preset;

