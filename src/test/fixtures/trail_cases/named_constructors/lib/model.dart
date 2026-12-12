class Item {
  final String title;
  final String path;
  final bool external;
  const Item({required this.title, required this.path, this.external = false});
  const Item.local({required this.title, required this.path}) : external = false;
  const Item.web(this.title, this.path) : external = true;
  factory Item.fromJson(Map<String, dynamic> json) => Item(title: json['t'], path: json['p']);
}
