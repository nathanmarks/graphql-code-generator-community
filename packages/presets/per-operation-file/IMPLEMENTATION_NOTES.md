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

