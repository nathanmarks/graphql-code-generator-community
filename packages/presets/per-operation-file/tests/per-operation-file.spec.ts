import { buildASTSchema, parse } from 'graphql';
import { preset } from '../src/index.js';

describe('per-operation-file preset', () => {
  const schemaDocumentNode = parse(/* GraphQL */ `
    type Query {
      user(id: String): User!
      users: [User!]!
    }

    type User {
      id: ID!
      email: String!
      username: String!
    }
  `);
  const schemaNode = buildASTSchema(schemaDocumentNode);

  describe('Basic Functionality', () => {
    it('should generate one file per operation', async () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNode,
        schema: schemaDocumentNode,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: String) {
                user(id: $id) {
                  id
                  username
                }
              }

              query GetUsers {
                users {
                  id
                  username
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(2);

      const filenames = 'map' in result && result.map(r => r.filename);
      expect(filenames).toContain('/src/queries/__generated__/GetUser.ts');
      expect(filenames).toContain('/src/queries/__generated__/GetUsers.ts');
    });

    it('should handle fragments', async () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNode,
        schema: schemaDocumentNode,
        documents: [
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment UserFields on User {
                id
                username
                email
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(1);
      expect(result[0].filename).toBe('/src/fragments/__generated__/UserFields.ts');
    });

    it('should use custom extension', async () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          extension: '.generated.ts',
        },
        schemaAst: schemaNode,
        schema: schemaDocumentNode,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser {
                users {
                  id
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result[0].filename).toBe('/src/queries/__generated__/GetUser.generated.ts');
    });

    it('should use custom folder', async () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          folder: 'codegen',
        },
        schemaAst: schemaNode,
        schema: schemaDocumentNode,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser {
                users {
                  id
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result[0].filename).toBe('/src/queries/codegen/GetUser.ts');
    });
  });
});

