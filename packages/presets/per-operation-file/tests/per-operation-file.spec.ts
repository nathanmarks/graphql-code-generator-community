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

  describe('Types Import Optimization', () => {
    const schemaWithEnums = parse(/* GraphQL */ `
      type Query {
        user(id: ID!): User!
        users: [User!]!
      }

      type User {
        id: ID!
        name: String!
        role: Role!
        status: UserStatus!
      }

      enum Role {
        ADMIN
        USER
      }

      enum UserStatus {
        ACTIVE
        INACTIVE
      }
    `);
    const schemaNodeWithEnums = buildASTSchema(schemaWithEnums);

    it('should NOT add types import to fragment with only scalars', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithEnums,
        schema: schemaWithEnums,
        documents: [
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment UserBasic on User {
                id
                name
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(1);
      expect(result[0].filename).toBe('/src/fragments/__generated__/UserBasic.ts');

      // Should NOT have types import (no enums used)
      const addPlugins = result[0].plugins.filter(p => 'add' in p);
      expect(addPlugins).toHaveLength(0);
    });

    it('should add types import to fragment with enum fields', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithEnums,
        schema: schemaWithEnums,
        documents: [
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment UserFull on User {
                id
                name
                role
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(1);
      expect(result[0].filename).toBe('/src/fragments/__generated__/UserFull.ts');

      // Should have types import (uses Role enum)
      const addPlugins = result[0].plugins.filter(p => 'add' in p);
      expect(addPlugins.length).toBeGreaterThan(0);
      expect(addPlugins[0]).toEqual({
        add: { content: expect.stringContaining('import * as Types from') },
      });
    });

    it('should NOT add types import to operation with only scalars', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithEnums,
        schema: schemaWithEnums,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUserBasic {
                users {
                  id
                  name
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(1);

      // Should NOT have types import
      const addPlugins = result[0].plugins.filter(p => 'add' in p);
      expect(addPlugins).toHaveLength(0);
    });

    it('should add types import to operation with enum fields', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithEnums,
        schema: schemaWithEnums,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUserFull {
                users {
                  id
                  name
                  role
                  status
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(1);

      // Should have types import (uses Role and UserStatus enums)
      const addPlugins = result[0].plugins.filter(p => 'add' in p);
      expect(addPlugins.length).toBeGreaterThan(0);
      expect(addPlugins[0]).toEqual({
        add: { content: expect.stringContaining('import * as Types from') },
      });
    });

    it('should only add types import to operations that need it (mixed file)', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithEnums,
        schema: schemaWithEnums,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query SimpleQuery {
                users {
                  id
                  name
                }
              }

              query ComplexQuery {
                users {
                  id
                  role
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(2);

      // SimpleQuery should NOT have types import
      const simpleQuery = 'find' in result && result.find(r => r.filename.includes('SimpleQuery'));
      const simpleAddPlugins = simpleQuery.plugins.filter(p => 'add' in p);
      expect(simpleAddPlugins).toHaveLength(0);

      // ComplexQuery SHOULD have types import
      const complexQuery = 'find' in result && result.find(r => r.filename.includes('ComplexQuery'));
      const complexAddPlugins = complexQuery.plugins.filter(p => 'add' in p);
      expect(complexAddPlugins.length).toBeGreaterThan(0);
      expect(complexAddPlugins[0]).toEqual({
        add: { content: expect.stringContaining('import * as Types from') },
      });
    });
  });
});

