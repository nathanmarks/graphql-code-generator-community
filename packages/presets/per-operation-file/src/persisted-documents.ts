import { createHash } from 'crypto';
import {
  DocumentNode,
  FragmentDefinitionNode,
  Kind,
  OperationDefinitionNode,
  print,
  visit,
} from 'graphql';
import type { Source } from '@graphql-tools/utils';

/**
 * Configuration for persisted documents output
 */
export interface PersistedDocumentsConfig {
  /**
   * Output path for the persisted-documents.json file
   * (relative to the baseOutputDir or absolute)
   */
  output: string;
}

/**
 * Adds __typename field to all selection sets matching Apollo Client's InMemoryCache behavior.
 *
 * Rules:
 * - Add __typename at the END of selection sets
 * - Skip root selection set of operations (query/mutation/subscription)
 * - DO add __typename to fragment root selection sets
 */
export function addTypenameToDocument(doc: DocumentNode): DocumentNode {
  return visit(doc, {
    SelectionSet(node, _key, parent) {
      // Skip root selection set of operations (parent is OperationDefinition)
      // But DON'T skip root selection set of fragments (they should get __typename)
      if (parent && (parent as any).kind === Kind.OPERATION_DEFINITION) {
        return node;
      }

      // Check if __typename already exists
      const hasTypename = node.selections.some(
        selection => selection.kind === Kind.FIELD && selection.name.value === '__typename',
      );

      if (hasTypename) {
        return node;
      }

      // Add __typename at the END (matching Apollo Client behavior)
      return {
        ...node,
        selections: [
          ...node.selections,
          {
            kind: Kind.FIELD,
            name: { kind: Kind.NAME, value: '__typename' },
          },
        ],
      };
    },
  });
}

/**
 * Collects all fragment names referenced in a document via FragmentSpread nodes
 */
export function collectFragmentReferences(doc: DocumentNode | FragmentDefinitionNode): Set<string> {
  const refs = new Set<string>();
  visit(doc, {
    FragmentSpread(node) {
      refs.add(node.name.value);
    },
  });
  return refs;
}

/**
 * Recursively collects all fragment dependencies (including nested)
 */
export function collectAllFragmentDeps(
  fragmentName: string,
  fragmentMap: Map<string, FragmentDefinitionNode>,
  collected: Set<string> = new Set(),
): Set<string> {
  if (collected.has(fragmentName)) return collected;
  collected.add(fragmentName);

  const fragment = fragmentMap.get(fragmentName);
  if (fragment) {
    const refs = collectFragmentReferences(fragment);
    for (const ref of refs) {
      collectAllFragmentDeps(ref, fragmentMap, collected);
    }
  }
  return collected;
}

/**
 * Sort the definitions in a document so that operations come before fragments,
 * and so that each kind of definition is sorted by name.
 *
 * This is a direct implementation of the sorting logic from @apollo/persisted-query-lists
 * to avoid an external dependency.
 */
export function sortTopLevelDefinitions(query: DocumentNode): DocumentNode {
  const definitions = [...query.definitions];

  definitions.sort((a, b) => {
    // This is a reverse sort by kind, so that OperationDefinition precedes FragmentDefinition.
    if (a.kind > b.kind) {
      return -1;
    }
    if (a.kind < b.kind) {
      return 1;
    }

    // Extract the name from each definition
    const aName =
      a.kind === Kind.OPERATION_DEFINITION || a.kind === Kind.FRAGMENT_DEFINITION
        ? (a.name?.value ?? '')
        : '';
    const bName =
      b.kind === Kind.OPERATION_DEFINITION || b.kind === Kind.FRAGMENT_DEFINITION
        ? (b.name?.value ?? '')
        : '';

    // Sort by name ascending.
    if (aName < bName) {
      return -1;
    }
    if (aName > bName) {
      return 1;
    }

    return 0;
  });

  return {
    ...query,
    definitions,
  };
}

/**
 * Generates persisted documents map from all documents.
 *
 * Returns a map of hash -> query body for all operations (not standalone fragments).
 * Each operation includes its fragment dependencies inline.
 */
export function generatePersistedDocuments(documents: Source[]): Record<string, string> {
  // Build fragment registry from all documents
  const fragmentMap = new Map<string, FragmentDefinitionNode>();

  for (const doc of documents) {
    if (!doc.document) continue;
    for (const def of doc.document.definitions) {
      if (def.kind === Kind.FRAGMENT_DEFINITION) {
        fragmentMap.set(def.name.value, def);
      }
    }
  }

  const result: Record<string, string> = {};

  for (const doc of documents) {
    if (!doc.document) continue;

    // Find operations in this document
    const operations = doc.document.definitions.filter(
      (def): def is OperationDefinitionNode => def.kind === Kind.OPERATION_DEFINITION,
    );

    // Skip documents with no operations (fragment-only files)
    if (operations.length === 0) continue;

    for (const operation of operations) {
      // Create a document with just this operation
      let operationDoc: DocumentNode = {
        kind: Kind.DOCUMENT,
        definitions: [operation],
      };

      // Collect all required fragments (recursively)
      const directRefs = collectFragmentReferences(operationDoc);
      const allFragments = new Set<string>();
      for (const ref of directRefs) {
        collectAllFragmentDeps(ref, fragmentMap, allFragments);
      }

      // Add fragment definitions to the document
      const fragmentDefs: FragmentDefinitionNode[] = [];
      for (const fragName of allFragments) {
        const frag = fragmentMap.get(fragName);
        if (frag) fragmentDefs.push(frag);
      }

      if (fragmentDefs.length > 0) {
        operationDoc = {
          ...operationDoc,
          definitions: [...operationDoc.definitions, ...fragmentDefs],
        };
      }

      // Add __typename to all selection sets (matching Apollo Client behavior)
      const docWithTypename = addTypenameToDocument(operationDoc);

      // Sort definitions (operation first, then fragments alphabetically)
      const sortedDoc = sortTopLevelDefinitions(docWithTypename);

      // Print the document
      const body = print(sortedDoc);

      // Skip empty documents
      if (!body || body.trim() === '') continue;

      // Hash is just for the JSON key - gets re-computed by generate-persisted-query-manifest
      const hash = createHash('sha256').update(body).digest('hex');

      result[hash] = body;
    }
  }

  return result;
}
