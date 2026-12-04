const CopyPlugin = require('copy-webpack-plugin');
const path = require('node:path');

module.exports = {
  mode: 'production',
  entry: { module: './src/module.tsx', 'datasource/module': './src/datasource/module.tsx' },
  output: { path: path.resolve(__dirname, 'dist/plugin'), library: { type: 'amd' } },
  externalsType: 'amd',
  externals: ['@grafana/data', '@grafana/runtime', '@grafana/ui', 'react', 'react-dom'],
  resolve: { extensions: ['.ts', '.tsx', '.js'] },
  module: { rules: [{ test: /\.tsx?$/, use: 'ts-loader', exclude: /node_modules/ }] },
  plugins: [new CopyPlugin({ patterns: [
    { from: 'src/plugin.json', to: 'plugin.json' },
    { from: 'src/datasource/plugin.json', to: 'datasource/plugin.json' },
    { from: 'src/img', to: 'img' },
    { from: 'src/img', to: 'datasource/img' },
  ] })],
};
