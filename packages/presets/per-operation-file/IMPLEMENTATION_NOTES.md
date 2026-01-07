# Per-Operation-File Preset - Implementation Notes

## Overview

This preset generates **one file per GraphQL operation or fragment**, named after the operation/fragment itself, rather than the source file.

## Key Differences from near-operation-file

| Aspect | near-operation-file | per-operation-file |
|--------|-------------------|-------------------|
| **Output Strategy** | One file per source file | One file per operation/fragment |
| **File Naming** | Based on source filename | Based on operation/fragment name |
| **Fragment Path Resolution** | Uses source file path | Uses fragment name path |

## Architecture

### Files

```
src/
├── index.ts                      # Main preset entry point
├── fragment-resolver.ts          # Fragment registry & import resolution
├── resolve-document-imports.ts   # Document-level import orchestration
└── utils.ts                      # Fragment analysis utilities
```

### Key Adaptations from near-operation-file

#### 1. Fragment Registry (fragment-resolver.ts)

**Original behavior:**
```typescript
const filePath = generateFilePath(documentRecord.location);
// Result: /src/fragments/user.generated.ts
```

**Our adaptation:**
```typescript
const filePath = generateOperationFilePath(
  documentRecord.location,
  fragmentName,  // KEY: Use fragment NAME
  folder,
  extension,
);
// Result: /src/fragments/__generated__/UserFields.ts
```

#### 2. Path Generation (utils.ts)

**New function:**
```typescript
export function generateOperationFilePath(
  sourceLocation: string,    // Where the source file is
  operationName: string,      // Name of the operation/fragment
  folder: string,             // Output folder
  extension: string,          // File extension
): string
```

#### 3. Main Preset Logic (index.ts)

**Split operations:**
```typescript
for (const source of sources) {
  const definitions = extractDefinitions(source.documents[0].document);

  for (const { name, definition } of definitions) {
    // Generate separate artifact for each operation/fragment
    const filename = generateOperationFilePath(source.documents[0].location, name, folder, extension);
    artifacts.push({ filename, documents: [singleDefDocument], ... });
  }
}
```

## Fragment Import Resolution

### How It Works

1. **Build Fragment Registry** - Map all fragments to their output paths
   ```typescript
   {
     "UserFields": {
       filePath: "/src/fragments/__generated__/UserFields.ts",
       node: FragmentDefinitionNode,
       ...
     }
   }
   ```

2. **Analyze Fragment Usage** - For each operation, determine which fragments it uses

3. **Generate Import Statements** - Create correct relative imports
   ```typescript
   // In /src/queries/__generated__/GetUser.ts
   import { UserFieldsFragment, UserFieldsFragmentDoc } from '../../fragments/__generated__/UserFields';
   ```

4. **Update Output Paths** - Each operation's fragment imports point to its actual output path
   ```typescript
   const updatedFragmentImports = source.fragmentImports.map(fragmentImport => ({
     ...fragmentImport,
     outputPath: filename, // Actual output path of THIS operation
   }));
   ```

### Example Flow

**Source Files:**
```typescript
// src/fragments/user.ts
fragment UserFields on User { id name }

// src/queries/user.ts
query GetUser { user { ...UserFields } }
query GetUsers { users { ...UserFields } }
```

**Processing:**

1. Fragment registry built:
   - `UserFields` → `/src/fragments/__generated__/UserFields.ts`

2. Process `GetUser`:
   - Output: `/src/queries/__generated__/GetUser.ts`
   - Imports: `UserFields` from `../../fragments/__generated__/UserFields`

3. Process `GetUsers`:
   - Output: `/src/queries/__generated__/GetUsers.ts`
   - Imports: `UserFields` from `../../fragments/__generated__/UserFields`

**Generated Files:**
```
src/
├── fragments/
│   └── __generated__/
│       └── UserFields.ts          # Fragment types
└── queries/
    └── __generated__/
        ├── GetUser.ts              # GetUser operation with UserFields import
        └── GetUsers.ts             # GetUsers operation with UserFields import
```

## Edge Cases Handled

### 1. Multiple Operations in One Source File
✅ Each operation gets its own file

### 2. Fragment Used by Multiple Operations
✅ Fragment generated once, imported by all users

### 3. Nested Fragment Dependencies
✅ Fragment registry tracks all dependencies recursively

### 4. Polymorphic Fragments (Unions/Interfaces)
✅ Analyzes actual types used and imports only necessary types

### 5. Same-File Fragments
✅ Avoids self-imports (fragments defined in same source as operation)

### 6. Duplicate Fragment Names
✅ Throws error if different fragments have same name

### 7. **Local Fragments Problem (CRITICAL)** ⚠️

**The Problem:**

When a source file contains BOTH an operation AND fragment in the same `gql` template:

```typescript
export const STORE_SELECTOR = gql`
  query StoreSelectorRetailerServices {
    availableRetailerServices {
      ...RetailerServicesData
    }
  }

  fragment RetailerServicesData on RetailerServices {
    pickupDistance
    services
  }
`
```

This creates ONE `DocumentNode` with TWO definitions. The fragment resolver sees `RetailerServicesData` as **LOCAL** to the query (same document).

But after our splitting, they become separate files:
- `StoreSelectorRetailerServices.ts` (query)
- `RetailerServicesData.ts` (fragment)

**The Issue:**

Without handling this:
- Query tries to use `...RetailerServicesData`
- Fragment is not in `externalFragments` (was marked as local)
- Validator error: **"Unknown fragment 'RetailerServicesData'"**

**The Solution (index.ts lines ~367-453):**

1. **Identify local fragments** (`findLocalFragments`):
   - Find all fragments in the same source file
   - Exclude the current definition being processed

2. **Convert to LoadedFragments** (`createLoadedFragments`):
   - Treat them as external fragments (level 0, isExternal: true)
   - Makes them available during code generation

3. **Generate fragment imports** (`createLocalFragmentImports`):
   - Create import declarations pointing to the split fragment files
   - Import path: `./RetailerServicesData.ts`

4. **Merge fragment data**:
   ```typescript
   const allExternalFragments = [
     ...source.externalFragments,  // From other files
     ...localFragmentNodes,         // From same file
   ];

   const allFragmentImports = [
     ...updatedFragmentImports,     // Imports from other files
     ...localFragmentImports,       // Imports from same-file fragments
   ];
   ```

**Why This Works:**

When the operation is generated, it has:
- Fragment node in `externalFragments` → No validation error
- Import declaration in `fragmentImports` → Generates correct import statement

**Code Location:**

If this causes issues or needs modification, look at:
- `index.ts` lines 367-453 (local fragment handling)
- Helper functions: `findLocalFragments`, `createLoadedFragments`, `createLocalFragmentImports`

**Reversion Strategy:**

To revert this feature (if it causes problems):
1. Remove the three helper functions (lines ~166-254)
2. In the main loop, remove local fragment handling:
   - Delete `findLocalFragments` call
   - Delete `createLoadedFragments` call
   - Delete `createLocalFragmentImports` call
   - Use `source.externalFragments` directly (don't merge with local)
   - Use `updatedFragmentImports` directly (don't merge with local)
3. Accept that same-file operations+fragments won't work (user must split them)

**Alternative Approach:**

Could detect this pattern and throw an error instead:
```typescript
if (definitions.length > 1 && hasOperationAndFragment(definitions)) {
  throw new Error(
    `Source file ${source.location} contains both operations and fragments. ` +
    `Please split them into separate files.`
  );
}
```

This would be simpler but less flexible for users migrating from other tools.

## Configuration

### Default Values

```typescript
{
  folder: '__generated__',        // Output folder relative to source
  extension: '.ts',              // File extension
  importTypesNamespace: 'Types', // Schema types import namespace
}
```

### Required

- `baseTypesPath`: Path to base schema types file

## Testing

Key test scenarios:

1. **Multiple operations per file** - Splits correctly
2. **Fragment imports** - Correct relative paths
3. **Custom folder/extension** - Respects configuration
4. **Polymorphic fragments** - Type analysis works
5. **Fragment dependencies** - Transitive imports

## Future Improvements

1. **Raw SDL Filtering** - Currently passes full source rawSDL, could filter to just the operation
2. **Parallel Processing** - Could batch process operations for performance
3. **Cache Fragment Registry** - Avoid rebuilding on incremental updates
4. **Custom Name Transform** - Allow customization of output filenames (e.g., kebab-case)

## Maintenance

When updating from near-operation-file changes:

1. Check for updates to fragment analysis logic (utils.ts)
2. Review changes to polymorphic type handling
3. Test edge cases from their test suite
4. Update fragment-resolver.ts if import generation changes

## Design Philosophy

**No Compromises**: We forked/adapted the code rather than hacking around it to ensure:
- ✅ All edge cases handled properly
- ✅ Full control over path generation
- ✅ Clean, maintainable code
- ✅ Leverage battle-tested fragment resolution
- ✅ Easy to understand and modify

