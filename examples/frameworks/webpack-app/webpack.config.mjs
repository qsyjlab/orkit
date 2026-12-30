import path from 'node:path'
import webpack from 'webpack'
import HtmlWebpackPlugin from 'html-webpack-plugin'

// orkit 注入 ORKIT_MODE 与 PORT；staging / dev 使用 development，prod 使用 production。
const port = Number(process.env.PORT ?? 8080)
const mode = process.env.ORKIT_MODE === 'prod' ? 'production' : 'development'

export default {
  mode,
  entry: './src/index.js',
  output: {
    path: path.resolve(process.cwd(), 'dist'),
    filename: 'main.[contenthash].js',
    clean: true,
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: 'index.html',
    }),
    new webpack.DefinePlugin({
      __ORKIT_MODE__: JSON.stringify(process.env.ORKIT_MODE ?? 'dev'),
    }),
  ],
  devServer: {
    host: '127.0.0.1',
    port,
    allowedHosts: 'all',
  },
}
