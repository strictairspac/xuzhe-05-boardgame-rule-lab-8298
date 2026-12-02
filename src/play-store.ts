import { defineStore } from 'pinia'
import { shallowRef } from 'vue'
import { play } from './core/play'

export const usePlay = defineStore('play', () => {
  const state = shallowRef(play.state())
  play.subscribe(() => { state.value = play.state() })
  return { state }
})

export { play }
