import { createOriginScene, originView } from '@native-vue-router/core-v2'
import { shallowRef } from 'vue'
import { lockAll } from '@/lib/identities'
import { useVault } from '@/lib/vault'
import HomeView from '@/views/HomeView.vue'

export const homeView = () => originView(HomeView, undefined, { key: 'home', name: 'Vault' })

/**
 * The scene is recreated on every lock. That unmounts every retained view
 * (and any secret rendered inside it) instead of merely hiding them. Home
 * shows the launch screen whenever no identity is open.
 */
export const scene = shallowRef<ReturnType<typeof createOriginScene>>(createOriginScene({ initial: homeView() }))
export const sceneId = shallowRef(0)

/** Tears the views down, then locks every identity that has a lock. */
export async function lockVault() {
  scene.value = createOriginScene({ initial: homeView() })
  sceneId.value++
  await lockAll()
  useVault().forgetCaches()
}
