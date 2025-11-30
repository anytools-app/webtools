#!/usr/bin/env node
import { greet } from './index.js'

const [, , nameArg] = process.argv

// デフォルトでは "world" を挨拶対象にする簡易 CLI
const message = greet(nameArg ?? 'world')
console.log(message)
