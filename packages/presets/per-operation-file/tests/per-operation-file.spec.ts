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

    it('should NOT add types import to fragment with only scalars and fragment spreads', () => {
      const schemaWithObjects = parse(/* GraphQL */ `
        type Query {
          items: [Item!]!
        }

        type Item {
          id: ID!
          name: String!
          details(shopId: ID!): ItemDetails
        }

        type ItemDetails {
          description: String!
          info: String!
        }

        type OtherFragment {
          value: String!
        }
      `);
      const schemaNodeWithObjects = buildASTSchema(schemaWithObjects);

      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithObjects,
        schema: schemaWithObjects,
        documents: [
          {
            location: '/src/fragments/item-details.ts',
            document: parse(/* GraphQL */ `
              fragment ItemDetailsFragment on ItemDetails {
                description
                info
              }
            `),
          },
          {
            location: '/src/fragments/other.ts',
            document: parse(/* GraphQL */ `
              fragment OtherData on OtherFragment {
                value
              }
            `),
          },
          {
            location: '/src/fragments/item.ts',
            document: parse(/* GraphQL */ `
              fragment ItemFragment on Item {
                id
                name
                details(shopId: $shopId) {
                  ...ItemDetailsFragment
                }
                ...OtherData
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      const itemFragment = 'find' in result && result.find(r => r.filename.includes('ItemFragment'));
      expect(itemFragment).toBeDefined();

      // Should NOT have types import (no enums, only scalars + object types + fragment spreads)
      const addPlugins = itemFragment.plugins.filter(p => 'add' in p);
      expect(addPlugins).toHaveLength(0);
    });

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

    it('should add types import to all operations (for Variables type)', () => {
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

      // Should have types import (operations always generate Variables type with Types.Exact)
      const addPlugins = result[0].plugins.filter(p => 'add' in p);
      expect(addPlugins.length).toBeGreaterThan(0);
      expect(addPlugins[0]).toEqual({
        add: { content: expect.stringContaining('import * as Types from') },
      });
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

    it('should add types import to all operations even in mixed files', () => {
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

      // Both operations should have types import (for Variables type with Types.Exact)
      const simpleQuery = 'find' in result && result.find(r => r.filename.includes('SimpleQuery'));
      const simpleAddPlugins = simpleQuery.plugins.filter(p => 'add' in p);
      expect(simpleAddPlugins.length).toBeGreaterThan(0);
      expect(simpleAddPlugins[0]).toEqual({
        add: { content: expect.stringContaining('import * as Types from') },
      });

      const complexQuery = 'find' in result && result.find(r => r.filename.includes('ComplexQuery'));
      const complexAddPlugins = complexQuery.plugins.filter(p => 'add' in p);
      expect(complexAddPlugins.length).toBeGreaterThan(0);
      expect(complexAddPlugins[0]).toEqual({
        add: { content: expect.stringContaining('import * as Types from') },
      });
    });
  });

  describe('Fragment with Variable Arguments', () => {
    const schemaWithArgs = parse(/* GraphQL */ `
      type Query {
        items(ids: [ID!]!): [Item!]!
      }

      type Item {
        id: ID!
        name: String!
        price(shopId: ID!, zoneId: ID!): Price
      }

      type Price {
        amount: Float!
        currency: String!
      }
    `);
    const schemaNodeWithArgs = buildASTSchema(schemaWithArgs);

    it('should handle fragments with fields that take variables', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {
          skipDocumentsValidation: {
            skipDuplicateValidation: true,
            skipValidationAgainstSchema: true,
          }
        },
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithArgs,
        schema: schemaWithArgs,
        documents: [
          {
            location: '/src/fragments/item.ts',
            document: parse(/* GraphQL */ `
              fragment ItemWithPrice on Item {
                id
                name
                price(shopId: $shopId, zoneId: $zoneId) {
                  amount
                  currency
                }
              }
            `),
          },
          {
            location: '/src/queries/items.ts',
            document: parse(/* GraphQL */ `
              query GetItems($ids: [ID!]!, $shopId: ID!, $zoneId: ID!) {
                items(ids: $ids) {
                  ...ItemWithPrice
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      // Should generate 2 files
      expect(result).toHaveLength(2);

      const fragmentFile = 'find' in result && result.find(r => r.filename.includes('ItemWithPrice'));
      const queryFile = 'find' in result && result.find(r => r.filename.includes('GetItems'));

      expect(fragmentFile).toBeDefined();
      expect(queryFile).toBeDefined();

      // Fragment should have the price field in its document
      const fragmentDoc = fragmentFile.documents[0].document;
      const fragmentDef = fragmentDoc.definitions[0];

      // Check that price field is present in the selection set
      expect(fragmentDef.kind).toBe('FragmentDefinition');
      if (fragmentDef.kind === 'FragmentDefinition') {
        const selections = fragmentDef.selectionSet.selections;
        const priceField = selections.find(
          (s: any) => s.kind === 'Field' && s.name.value === 'price'
        );

        expect(priceField).toBeDefined();
      }
    });

    it('should generate correct types for fragments with field arguments (integration test)', async () => {
      // Using preset directly with executeCodegen's expected format
      const schema = buildASTSchema(schemaWithArgs);

      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {
          skipDocumentsValidation: {
            skipDuplicateValidation: true,
            skipValidationAgainstSchema: true,
          }
        },
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schema,
        schema: schemaWithArgs,
        documents: [
          {
            location: '/src/items.ts',
            document: parse(/* GraphQL */ `
              fragment Items_item on Item {
                id
                name
                price(shopId: $shopId, zoneId: $zoneId) {
                  amount
                  currency
                }
              }

              query Items($ids: [ID!]!, $shopId: ID!, $zoneId: ID!) {
                items(ids: $ids) {
                  ...Items_item
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      expect(result).toHaveLength(2);

      const fragmentArtifact = 'find' in result && result.find(r => r.filename.includes('Items_item'));
      const queryArtifact = 'find' in result && result.find(r => r.filename.endsWith('Items.ts'));

      expect(fragmentArtifact).toBeDefined();
      expect(queryArtifact).toBeDefined();

      // Verify fragment document structure
      const fragmentDoc = fragmentArtifact.documents[0].document;
      const fragmentDef = fragmentDoc.definitions.find(d => d.kind === 'FragmentDefinition');

      expect(fragmentDef).toBeDefined();

      // Verify query has the local fragment in externalFragments and fragmentImports
      expect(queryArtifact.config.externalFragments.map((f: any) => f.name)).toContain('Items_item');
      expect(queryArtifact.config.fragmentImports.length).toBeGreaterThan(0);
    });
  });

  describe('Fragment Import Filtering', () => {
    /**
     * Tests that each generated file only imports the fragments it actually uses,
     * not all fragments from the source file.
     *
     * Scenario: Source file has query + 3 local fragments, only one of which the query uses.
     * Each fragment should only get imports for fragments IT references.
     */
    it('should only import fragments that are actually used by each definition', () => {
      const schema = parse(/* GraphQL */ `
        type Query {
          order: Order!
        }

        type Order {
          id: ID!
          customer: Customer!
          items: [OrderItem!]!
          tracking: Tracking!
        }

        type Customer {
          id: ID!
          name: String!
        }

        type OrderItem {
          id: ID!
          name: String!
          price: Float!
        }

        type Tracking {
          id: ID!
          status: String!
        }
      `);
      const schemaNode = buildASTSchema(schema);

      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNode,
        schema: schema,
        documents: [
          {
            location: '/src/order/queries.ts',
            document: parse(/* GraphQL */ `
              query GetOrder {
                order {
                  ...OrderFields
                }
              }

              fragment OrderFields on Order {
                id
                customer {
                  ...CustomerFields
                }
              }

              fragment CustomerFields on Customer {
                id
                name
              }

              fragment TrackingFields on Tracking {
                id
                status
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      // Should generate 4 files: GetOrder, OrderFields, CustomerFields, TrackingFields
      expect(result).toHaveLength(4);

      const getOrderArtifact = 'find' in result && result.find(r => r.filename.includes('GetOrder'));
      const orderFieldsArtifact = 'find' in result && result.find(r => r.filename.includes('OrderFields'));
      const customerFieldsArtifact = 'find' in result && result.find(r => r.filename.includes('CustomerFields'));
      const trackingFieldsArtifact = 'find' in result && result.find(r => r.filename.includes('TrackingFields'));

      expect(getOrderArtifact).toBeDefined();
      expect(orderFieldsArtifact).toBeDefined();
      expect(customerFieldsArtifact).toBeDefined();
      expect(trackingFieldsArtifact).toBeDefined();

      // GetOrder directly uses OrderFields only
      // CustomerFields is a TRANSITIVE dependency (OrderFields → CustomerFields)
      // so it should NOT be imported by GetOrder (OrderFields.ts handles that import)
      const getOrderFragmentImports = getOrderArtifact.config.fragmentImports;
      const getOrderImportedFragments = getOrderFragmentImports.flatMap((imp: any) =>
        imp.importSource.identifiers.map((id: any) => id.name)
      );
      expect(getOrderImportedFragments.some((name: string) => name.includes('OrderFields'))).toBe(true);
      // Should NOT import CustomerFields (transitive - handled by OrderFields.ts)
      expect(getOrderImportedFragments.some((name: string) => name.includes('CustomerFields'))).toBe(false);
      // Should NOT import TrackingFields (not used at all)
      expect(getOrderImportedFragments.some((name: string) => name.includes('TrackingFields'))).toBe(false);

      // But GetOrder SHOULD have all needed fragments in externalFragments for type resolution
      const getOrderExternalFragments = getOrderArtifact.config.externalFragments.map((f: any) => f.name);
      expect(getOrderExternalFragments).toContain('OrderFields');
      expect(getOrderExternalFragments).toContain('CustomerFields');
      expect(getOrderExternalFragments).not.toContain('TrackingFields');

      // OrderFields uses CustomerFields
      const orderFieldsFragmentImports = orderFieldsArtifact.config.fragmentImports;
      const orderFieldsImportedFragments = orderFieldsFragmentImports.flatMap((imp: any) =>
        imp.importSource.identifiers.map((id: any) => id.name)
      );
      expect(orderFieldsImportedFragments.some((name: string) => name.includes('CustomerFields'))).toBe(true);
      // Should NOT import TrackingFields (not used by OrderFields)
      expect(orderFieldsImportedFragments.some((name: string) => name.includes('TrackingFields'))).toBe(false);

      // CustomerFields uses nothing - should have no fragment imports
      const customerFieldsFragmentImports = customerFieldsArtifact.config.fragmentImports;
      expect(customerFieldsFragmentImports).toHaveLength(0);

      // TrackingFields uses nothing - should have no fragment imports
      const trackingFieldsFragmentImports = trackingFieldsArtifact.config.fragmentImports;
      expect(trackingFieldsFragmentImports).toHaveLength(0);
    });

    it('should not import sibling fragments that are not referenced', () => {
      const schema = parse(/* GraphQL */ `
        type Query {
          promo: Promo!
        }

        type Promo {
          id: ID!
          image: Image!
          tracking: Tracking!
        }

        type Image {
          url: String!
          alt: String!
        }

        type Tracking {
          name: String!
        }
      `);
      const schemaNode = buildASTSchema(schema);

      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNode,
        schema: schema,
        documents: [
          {
            location: '/src/promo/queries.ts',
            document: parse(/* GraphQL */ `
              query GetPromo {
                promo {
                  id
                  image {
                    ...PromoImage
                  }
                  tracking {
                    ...PromoTracking
                  }
                }
              }

              fragment PromoImage on Image {
                url
                alt
              }

              fragment PromoTracking on Tracking {
                name
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      // Should generate 3 files
      expect(result).toHaveLength(3);

      const promoImageArtifact = 'find' in result && result.find(r => r.filename.includes('PromoImage'));
      const promoTrackingArtifact = 'find' in result && result.find(r => r.filename.includes('PromoTracking'));

      expect(promoImageArtifact).toBeDefined();
      expect(promoTrackingArtifact).toBeDefined();

      // PromoImage should NOT import PromoTracking (they're siblings, not dependencies)
      const promoImageImports = promoImageArtifact.config.fragmentImports;
      expect(promoImageImports).toHaveLength(0);

      // PromoTracking should NOT import PromoImage
      const promoTrackingImports = promoTrackingArtifact.config.fragmentImports;
      expect(promoTrackingImports).toHaveLength(0);
    });

    it('should only import direct dependencies, not transitive ones', () => {
      /**
       * Tests the transitive dependency case:
       * Query → FragA → FragB
       *
       * Query should:
       * - IMPORT only FragA (direct dependency)
       * - Have FragA AND FragB in externalFragments (plugin needs both for types)
       *
       * FragA should:
       * - IMPORT FragB (its direct dependency)
       */
      const schema = parse(/* GraphQL */ `
        type Query {
          product: Product!
        }

        type Product {
          id: ID!
          name: String!
          details: ProductDetails!
        }

        type ProductDetails {
          description: String!
          image: Image!
        }

        type Image {
          url: String!
          alt: String!
        }
      `);
      const schemaNode = buildASTSchema(schema);

      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNode,
        schema: schema,
        documents: [
          {
            location: '/src/product/queries.ts',
            document: parse(/* GraphQL */ `
              query GetProduct {
                product {
                  ...ProductFields
                }
              }

              fragment ProductFields on Product {
                id
                name
                details {
                  ...ProductDetailsFields
                }
              }

              fragment ProductDetailsFields on ProductDetails {
                description
                image {
                  ...ImageFields
                }
              }

              fragment ImageFields on Image {
                url
                alt
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      // Should generate 4 files
      expect(result).toHaveLength(4);

      const queryArtifact = 'find' in result && result.find(r => r.filename.includes('GetProduct'));
      const productFieldsArtifact = 'find' in result && result.find(r => r.filename.includes('ProductFields'));
      const productDetailsFieldsArtifact = 'find' in result && result.find(r => r.filename.includes('ProductDetailsFields'));
      const imageFieldsArtifact = 'find' in result && result.find(r => r.filename.includes('ImageFields'));

      expect(queryArtifact).toBeDefined();
      expect(productFieldsArtifact).toBeDefined();
      expect(productDetailsFieldsArtifact).toBeDefined();
      expect(imageFieldsArtifact).toBeDefined();

      // Query: should have all 3 fragments in externalFragments (for type resolution)
      const queryExternalFragments = queryArtifact.config.externalFragments.map((f: any) => f.name);
      expect(queryExternalFragments).toContain('ProductFields');
      expect(queryExternalFragments).toContain('ProductDetailsFields');
      expect(queryExternalFragments).toContain('ImageFields');

      // Query: should only IMPORT ProductFields (direct dependency)
      const queryImports = queryArtifact.config.fragmentImports.flatMap((imp: any) =>
        imp.importSource.identifiers.map((id: any) => id.name)
      );
      expect(queryImports.some((name: string) => name.includes('ProductFields'))).toBe(true);
      // Should NOT import transitive dependencies directly
      expect(queryImports.some((name: string) => name.includes('ProductDetailsFields'))).toBe(false);
      expect(queryImports.some((name: string) => name.includes('ImageFields'))).toBe(false);

      // ProductFields: should import ProductDetailsFields (its direct dependency)
      const productFieldsImports = productFieldsArtifact.config.fragmentImports.flatMap((imp: any) =>
        imp.importSource.identifiers.map((id: any) => id.name)
      );
      expect(productFieldsImports.some((name: string) => name.includes('ProductDetailsFields'))).toBe(true);
      // Should NOT import ImageFields directly (that's ProductDetailsFields' job)
      expect(productFieldsImports.some((name: string) => name.includes('ImageFields'))).toBe(false);

      // ProductDetailsFields: should import ImageFields (its direct dependency)
      const productDetailsFieldsImports = productDetailsFieldsArtifact.config.fragmentImports.flatMap((imp: any) =>
        imp.importSource.identifiers.map((id: any) => id.name)
      );
      expect(productDetailsFieldsImports.some((name: string) => name.includes('ImageFields'))).toBe(true);

      // ImageFields: has no dependencies
      const imageFieldsImports = imageFieldsArtifact.config.fragmentImports;
      expect(imageFieldsImports).toHaveLength(0);
    });
  });

  describe('Persisted Documents', () => {
    const schemaWithTypes = parse(/* GraphQL */ `
      type Query {
        user(id: ID!): User!
        users: [User!]!
        product(id: ID!): Product!
      }

      type Mutation {
        updateUser(id: ID!, name: String!): User!
      }

      type User {
        id: ID!
        name: String!
        email: String!
        profile: Profile!
      }

      type Profile {
        bio: String
        avatar: String
      }

      type Product {
        id: ID!
        name: String!
        price: Float!
      }
    `);
    const schemaNodeWithTypes = buildASTSchema(schemaWithTypes);

    it('should generate persisted documents file when configured', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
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

      // Should have 2 artifacts: 1 operation + 1 persisted documents JSON
      expect(result).toHaveLength(2);

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );
      expect(persistedDocsArtifact).toBeDefined();
      expect(persistedDocsArtifact.filename).toBe('src/build/persisted-documents.json');
    });

    it('should not generate persisted documents file when not configured', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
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

      // Should only have 1 artifact for the operation
      expect(result).toHaveLength(1);

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );
      expect(persistedDocsArtifact).toBeFalsy();
    });

    it('should only include operations in persisted documents (not standalone fragments)', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment UserFields on User {
                id
                name
                email
              }
            `),
          },
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  ...UserFields
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );
      expect(persistedDocsArtifact).toBeDefined();

      // Execute the plugin to get the content
      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);

      // Should have exactly 1 entry (the query, not the standalone fragment)
      expect(Object.keys(content)).toHaveLength(1);

      // The entry should contain the query
      const entries = Object.values(content) as string[];
      expect(entries[0]).toContain('query GetUser');
      expect(entries[0]).toContain('UserFields'); // Fragment should be inlined
    });

    it('should inline fragment dependencies with operations', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/fragments/profile.ts',
            document: parse(/* GraphQL */ `
              fragment ProfileFields on Profile {
                bio
                avatar
              }
            `),
          },
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment UserFields on User {
                id
                name
                profile {
                  ...ProfileFields
                }
              }
            `),
          },
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  ...UserFields
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );

      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);

      // Should have exactly 1 entry
      expect(Object.keys(content)).toHaveLength(1);

      const entries = Object.values(content) as string[];
      const queryBody = entries[0];

      // Should contain the operation
      expect(queryBody).toContain('query GetUser');
      // Should contain both fragments (recursively resolved)
      expect(queryBody).toContain('fragment UserFields on User');
      expect(queryBody).toContain('fragment ProfileFields on Profile');
    });

    it('should add __typename to nested selection sets but not root', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  id
                  name
                  profile {
                    bio
                  }
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );

      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);
      const queryBody = Object.values(content)[0] as string;

      // Should have __typename in nested selection sets
      // The user selection set should have __typename
      expect(queryBody).toMatch(/user\(id: \$id\) \{[\s\S]*__typename[\s\S]*\}/);
      // The profile selection set should have __typename
      expect(queryBody).toMatch(/profile \{[\s\S]*__typename[\s\S]*\}/);

      // But NOT at the root query level (between 'query GetUser' and 'user(')
      // The query should start with just the operation, not __typename
      expect(queryBody).toMatch(/^query GetUser\(\$id: ID!\) \{\s*user/);
    });

    it('should add __typename to fragment root selection sets', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment UserFields on User {
                id
                name
              }
            `),
          },
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  ...UserFields
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );

      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);
      const queryBody = Object.values(content)[0] as string;

      // Fragment's root selection set should have __typename
      expect(queryBody).toMatch(/fragment UserFields on User \{[\s\S]*__typename[\s\S]*\}/);
    });

    it('should handle multiple operations', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  id
                  name
                }
              }

              query GetUsers {
                users {
                  id
                  name
                }
              }
            `),
          },
          {
            location: '/src/mutations/user.ts',
            document: parse(/* GraphQL */ `
              mutation UpdateUser($id: ID!, $name: String!) {
                updateUser(id: $id, name: $name) {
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

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );

      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);

      // Should have 3 entries (2 queries + 1 mutation)
      expect(Object.keys(content)).toHaveLength(3);

      const bodies = Object.values(content) as string[];
      expect(bodies.some(b => b.includes('query GetUser'))).toBe(true);
      expect(bodies.some(b => b.includes('query GetUsers'))).toBe(true);
      expect(bodies.some(b => b.includes('mutation UpdateUser'))).toBe(true);
    });

    it('should sort definitions with operations first, then fragments alphabetically', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/fragments/user.ts',
            document: parse(/* GraphQL */ `
              fragment ZUserFields on User {
                id
              }
              fragment AProfileFields on Profile {
                bio
              }
            `),
          },
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  ...ZUserFields
                  profile {
                    ...AProfileFields
                  }
                }
              }
            `),
          },
        ],
        plugins: [{ 'typescript-operations': {} }],
        pluginMap: { 'typescript-operations': {} as any },
      });

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );

      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);
      const queryBody = Object.values(content)[0] as string;

      // Operation should come first
      const queryIndex = queryBody.indexOf('query GetUser');
      const aFragmentIndex = queryBody.indexOf('fragment AProfileFields');
      const zFragmentIndex = queryBody.indexOf('fragment ZUserFields');

      expect(queryIndex).toBeLessThan(aFragmentIndex);
      expect(queryIndex).toBeLessThan(zFragmentIndex);
      // Fragments should be sorted alphabetically
      expect(aFragmentIndex).toBeLessThan(zFragmentIndex);
    });

    it('should generate unique hashes for each operation', () => {
      const result = preset.buildGeneratesSection({
        baseOutputDir: './src/',
        config: {},
        presetConfig: {
          baseTypesPath: 'types.ts',
          persistedDocuments: {
            output: 'build/persisted-documents.json',
          },
        },
        schemaAst: schemaNodeWithTypes,
        schema: schemaWithTypes,
        documents: [
          {
            location: '/src/queries/user.ts',
            document: parse(/* GraphQL */ `
              query GetUser($id: ID!) {
                user(id: $id) {
                  id
                }
              }

              query GetUsers {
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

      const persistedDocsArtifact = 'find' in result && result.find(r =>
        r.filename.includes('persisted-documents.json')
      );

      const pluginResult = persistedDocsArtifact.pluginMap['persisted-documents'].plugin();
      const content = JSON.parse(pluginResult.content);

      const hashes = Object.keys(content);
      expect(hashes).toHaveLength(2);
      // All hashes should be unique
      expect(new Set(hashes).size).toBe(2);
      // Hashes should be 64 character hex strings (SHA-256)
      hashes.forEach(hash => {
        expect(hash).toMatch(/^[a-f0-9]{64}$/);
      });
    });
  });
});

