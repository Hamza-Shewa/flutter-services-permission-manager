extension Nav on BuildContext {
  void replace(AppRoute route) => GoRouter.of(this).go(route.toPath);
}
