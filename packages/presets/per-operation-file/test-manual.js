const { buildASTSchema, parse } = require('graphql');

console.log('Starting manual test...');

try {
  // Try to import the preset
  const { preset } = require('./src/index.ts');
  console.log('✓ Preset imported successfully');

  const schemaDocumentNode = parse(`
    type Query {
      user(id: String): User!
    }
    type User {
      id: ID!
      username: String!
    }
  `);

  const schemaNode = buildASTSchema(schemaDocumentNode);
  console.log('✓ Schema built successfully');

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
        document: parse(`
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
    pluginMap: { 'typescript-operations': {} },
  });

  console.log('✓ Preset executed successfully');
  console.log(`Generated ${result.length} files:`);
  result.forEach(r => console.log(`  - ${r.filename}`));

} catch (error) {
  console.error('✗ Error:', error.message);
  console.error(error.stack);
  process.exit(1);
}

