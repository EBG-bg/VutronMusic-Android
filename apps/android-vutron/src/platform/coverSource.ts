interface CoverSource {
  coverLocalUri?: string
  coverImgUrl?: string
  picLocalUri?: string
  picUrl?: string
}

// Recommendations and saved playlists can describe the same artwork with different fields.
export function remoteCoverOf(item: CoverSource) {
  return item.coverImgUrl || item.picUrl
}

export function coverOf(item: CoverSource) {
  return item.coverLocalUri || item.picLocalUri || remoteCoverOf(item) || ''
}
