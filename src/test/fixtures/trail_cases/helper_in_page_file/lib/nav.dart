extension Nav on BuildContext {
  void pushNavigation(String route, {Object? extra}) => GoRouter.of(this).push(route, extra: extra);
}
