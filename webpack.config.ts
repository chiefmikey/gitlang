import path from 'node:path';

import CopyWebpackPlugin from 'copy-webpack-plugin';
import HtmlWebpackPlugin from 'html-webpack-plugin';
import sveltePreprocess from 'svelte-preprocess';
import type { Configuration } from 'webpack';

const mode = process.env.NODE_ENV as
  | 'development'
  | 'none'
  | 'production'
  | undefined;
const production = mode === 'production';
const coverage = process.env.COVERAGE === 'true';

const SRC_DIR = path.join(path.resolve(), '/client/src');
const PUBLIC_DIR = path.join(path.resolve(), '/public');
const BUILD_DIR = path.join(path.resolve(), '/build');

const configuration: Configuration = {
  devtool: production && !coverage ? false : 'source-map',
  entry: `${SRC_DIR}/index.ts`,
  experiments: { topLevelAwait: true },
  mode: production ? 'production' : 'development',
  module: {
    rules: [
      {
        exclude: /node_modules/,
        test: /\.(js|jsx|ts|tsx)$/,
        use: [
          {
            loader: 'babel-loader',
            options: {
              plugins: coverage ? ['istanbul'] : [],
              presets: [
                [
                  '@babel/preset-env',
                  {
                    targets: {
                      browsers: ['> 1%', 'last 2 versions', 'not dead'],
                    },
                  },
                ],
                ['@babel/preset-typescript', { jsxPragma: 'h' }],
              ],
            },
          },
        ],
      },
      {
        // The page template is handled by html-webpack-plugin, not svelte-loader.
        exclude: `${PUBLIC_DIR}/index.html`,
        test: /\.(html|svelte)$/,
        use: {
          loader: 'svelte-loader',
          options: {
            compilerOptions: { dev: !production },
            // emitCss: production,
            hotReload: !production,
            preprocess: sveltePreprocess({
              postcss: true,
              scss: { includePaths: ['src'] },
            }),
          },
        },
      },
      {
        exclude: /svelte\.\d+\.css/,
        test: /\.css$/,
        use: ['style-loader', 'css-loader', 'postcss-loader'],
      },
      {
        test: /\.s[ac]ss$/i,
        use: ['style-loader', 'css-loader', 'sass-loader'],
      },
    ],
  },
  output: {
    chunkFilename: 'dist/[name].[id].[contenthash:12].js',
    clean: true,
    filename: 'dist/bundle.[contenthash:12].js',
    path: BUILD_DIR,
    publicPath: '/',
  },
  plugins: [
    new HtmlWebpackPlugin({
      filename: 'index.html',
      inject: 'body',
      minify: false,
      scriptLoading: 'blocking',
      template: `${PUBLIC_DIR}/index.html`,
    }),
    new CopyWebpackPlugin({
      patterns: [{ from: `${PUBLIC_DIR}/assets`, to: 'assets' }],
    }),
  ],
  resolve: {
    extensions: ['.mjs', '.js', '.svelte', '.ts', '.tsx'],
    fullySpecified: false,
    mainFields: ['svelte', 'browser', 'module', 'main', 'index'],
  },
};

export default configuration;
