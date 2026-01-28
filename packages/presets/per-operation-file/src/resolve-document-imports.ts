import { FragmentDefinitionNode, GraphQLSchema } from 'graphql';
import { isUsingTypes, Types } from '@graphql-codegen/plugin-helpers';
import {
  FragmentImport,
  generateImportStatement,
  ImportDeclaration,
  ImportSource,
  LoadedFragment,
  resolveImportSource,
} from '@graphql-codegen/visitor-plugin-common';
import { Source } from '@graphql-tools/utils';
import buildFragmentResolver from './fragment-resolver.js';

export type FragmentRegistry = {
  [fragmentName: string]: {
    location: string;
    importNames: string[];
    onType: string;
    node: FragmentDefinitionNode;
  };
};

export type DocumentImportResolverOptions = {
  baseDir: string;
  /**
   * Schema base types source
   */
  schemaTypesSource: string | ImportSource;
  /**
   * Should `import type` be used
   */
  typesImport: boolean;
  /**
   * Folder for generated files
   */
  folder: string;
  /**
   * Extension for generated files
   */
  extension: string;
};

interface ResolveDocumentImportResult {
  filename: string;
  documents: [Source];
  importStatements: string[];
  fragmentImports: ImportDeclaration<FragmentImport>[];
  externalFragments: LoadedFragment<{
    level: number;
  }>[];
}

/**
 * Transform the preset's provided documents into single-file generator sources, while resolving fragment and user-defined imports
 *
 * Resolves user provided imports and fragment imports using the `DocumentImportResolverOptions`.
 * Does not define specific plugins, but rather returns a string[] of `importStatements` for the calling plugin to make use of
 */
export function resolveDocumentImports<T>(
  presetOptions: Types.PresetFnArgs<T>,
  schemaObject: GraphQLSchema,
  importResolverOptions: DocumentImportResolverOptions,
  dedupeFragments = false,
): { results: ResolveDocumentImportResult[]; fragmentRegistry: any } {
  const { resolveFragments, fragmentRegistry } = buildFragmentResolver(
    importResolverOptions,
    presetOptions,
    schemaObject,
    dedupeFragments,
  );
  const { baseOutputDir, documents } = presetOptions;
  const { schemaTypesSource, baseDir, typesImport } = importResolverOptions;

  const results = documents.map(documentFile => {
    try {
      // NOTE: We pass a placeholder filename here since we'll generate proper filenames per-operation later
      // The important part is that fragment resolution will use the correct paths from the registry
      const placeholderFilePath = documentFile.location;

      const importStatements: string[] = [];
      const { externalFragments, fragmentImports } = resolveFragments(
        placeholderFilePath,
        documentFile.document,
      );

      const externalFragmentsInjectedDocument = {
        ...documentFile.document,
        definitions: [
          ...documentFile.document.definitions,
          ...externalFragments.map(fragment => fragment.node),
        ],
      };

      if (isUsingTypes(externalFragmentsInjectedDocument, [], schemaObject)) {
        const schemaTypesImportStatement = generateImportStatement({
          baseDir,
          emitLegacyCommonJSImports: presetOptions.config.emitLegacyCommonJSImports,
          importExtension: presetOptions.config.importExtension,
          importSource: resolveImportSource(schemaTypesSource),
          baseOutputDir,
          outputPath: placeholderFilePath,
          typesImport,
        });
        importStatements.unshift(schemaTypesImportStatement);
      }

      return {
        filename: placeholderFilePath,
        documents: [documentFile] as [Source],
        importStatements,
        fragmentImports,
        externalFragments,
      };
    } catch (e) {
      throw new Error(
        `Unable to validate GraphQL document! \n
         File ${documentFile.location} caused error:
         ${e.message || e.toString()}`,
      );
    }
  });

  return { results, fragmentRegistry };
}

