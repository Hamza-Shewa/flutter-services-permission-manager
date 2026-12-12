// Getters written inside the enum, with a block body.
enum AppRoute {
  root,
  login,
  details;

  String get toPath {
    return '/$name';
  }

  String get toSubPath {
    return name;
  }
}

// A path held in a field, and a name built from the value's name.
enum Screen {
  home('/'),
  profile('/user/profile');

  const Screen(this.location);
  final String location;

  String get routeName => 'screen-$name';
}

// A getter in an extension, built from a prefix and the value's name.
enum Tab { feed, search }

extension TabPath on Tab {
  String get path => '/tabs/${this.name}';
}

// Not a route enum: `label` is a getter too, but no router declaration uses the enum.
enum Mood {
  happy;

  String get label => '/$name';
}
