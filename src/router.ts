import { createRouter, createWebHistory } from 'vue-router'
import Overview from './pages/Overview.vue'
import Records from './pages/Records.vue'
import Trial from './pages/Trial.vue'
import Workbench from './pages/Workbench.vue'
import Handoff from './pages/Handoff.vue'
import { routes } from './core/workspace'

export default createRouter({
  history: createWebHistory(),
  routes: [
    { path: routes[0], component: Overview },
    { path: routes[1], component: Records },
    { path: routes[2], component: Trial },
    { path: routes[3], component: Workbench },
    { path: routes[4], component: Handoff },
    { path: '/:pathMatch(.*)*', redirect: '/' },
  ],
})
